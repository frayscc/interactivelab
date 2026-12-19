#!/usr/bin/env python3
"""Read macOS GPU counters for one steady-state window. Python 3, no sudo.

    python3 scripts/rendering-spike/gpu-power.py 6

The AGX driver reports sampled device utilization. GPUPH residency and GPU
Energy are independent interval counters. All include unrelated processes.
The Energy Model estimates GPU energy, not wall power or per-tab energy.
IOReport is a private API. Fail visibly on unsupported schemas and hosts.
"""
import argparse
import ctypes as c
import json
import math
import platform
import re
import time


def bind(library, name, result, *args):
    fn = getattr(library, name)
    fn.restype = result
    fn.argtypes = args
    return fn


def require(value, label):
    if not value:
        raise RuntimeError(label)
    return value


class Counters:
    def __init__(self):
        require(platform.system() == 'Darwin' and platform.machine() == 'arm64',
                'This sampler requires native Apple Silicon macOS')
        cf = c.CDLL('/System/Library/Frameworks/CoreFoundation.framework/CoreFoundation')
        io = c.CDLL('/System/Library/Frameworks/IOKit.framework/IOKit')
        report = c.CDLL('/usr/lib/libIOReport.dylib')
        ptr, u32, i64, chars = c.c_void_p, c.c_uint32, c.c_int64, c.c_char_p
        string = bind(cf, 'CFStringCreateWithCString', ptr, ptr, chars, u32)
        self.get_string = bind(cf, 'CFStringGetCString', c.c_bool, ptr, chars, i64, u32)
        self.get = bind(cf, 'CFDictionaryGetValue', ptr, ptr, ptr)
        self.count = bind(cf, 'CFArrayGetCount', i64, ptr)
        self.item = bind(cf, 'CFArrayGetValueAtIndex', ptr, ptr, i64)
        self.release = bind(cf, 'CFRelease', None, ptr)
        self.number = bind(cf, 'CFNumberGetValue', c.c_bool, ptr, i64, c.POINTER(i64))

        def key(s):
            return string(None, s.encode(), 0x08000100)  # kCFStringEncodingUTF8

        self.list_key = key('IOReportChannels')
        self.stats = key('PerformanceStatistics')
        self.utilization = key('Device Utilization %')
        match = bind(io, 'IOServiceMatching', ptr, chars)
        service = bind(io, 'IOServiceGetMatchingService', u32, u32, ptr)
        self.property = bind(io, 'IORegistryEntryCreateCFProperty', ptr, u32, ptr, ptr, u32)
        self.gpu = require(service(0, match(b'AGXAccelerator')), 'AGXAccelerator unavailable')

        channels = bind(report, 'IOReportCopyChannelsInGroup', ptr, ptr, ptr, i64, i64, i64)
        subscribe = bind(report, 'IOReportCreateSubscription', ptr, ptr, ptr, c.POINTER(ptr), i64, ptr)
        self.snapshot = bind(report, 'IOReportCreateSamples', ptr, ptr, ptr, ptr)
        self.delta = bind(report, 'IOReportCreateSamplesDelta', ptr, ptr, ptr, ptr)
        self.name = bind(report, 'IOReportChannelGetChannelName', ptr, ptr)
        self.unit = bind(report, 'IOReportChannelGetUnitLabel', ptr, ptr)
        self.scalar = bind(report, 'IOReportSimpleGetIntegerValue', i64, ptr, c.c_int)
        self.state_count = bind(report, 'IOReportStateGetCount', c.c_int, ptr)
        self.state_name = bind(report, 'IOReportStateGetNameForIndex', ptr, ptr, c.c_int)
        self.ticks = bind(report, 'IOReportStateGetResidency', i64, ptr, c.c_int)

        # Hold both subscriptions for the lifetime of this one-shot process.
        self.sources = []
        for group, subgroup in [('Energy Model', None), ('GPU Stats', 'GPU Performance States')]:
            available = require(channels(key(group), key(subgroup) if subgroup else None, 0, 0, 0), group)
            actual = ptr()
            token = require(subscribe(None, available, c.byref(actual), 0, None), group)
            self.sources.append((token, require(actual, group)))

    def text(self, value):
        buf = c.create_string_buffer(256)
        if value and self.get_string(value, buf, len(buf), 0x08000100):
            return buf.value.decode('utf-8')
        return ''

    def busy(self):
        props = require(self.property(self.gpu, self.stats, None, 0), 'Missing AGX statistics')
        try:
            value = require(self.get(props, self.utilization), 'Missing AGX device utilization')
            result = c.c_int64()
            require(self.number(value, 4, c.byref(result)), 'Invalid AGX utilization')  # SInt64
            require(0 <= result.value <= 100, 'Invalid utilization percentage')
            return result.value
        finally:
            self.release(props)

    def sample(self):
        return [require(self.snapshot(token, keys, None), 'IOReport snapshot failed')
                for token, keys in self.sources]

    def difference(self, before, after):
        result = []
        for a, b, target, units in zip(before, after, ['GPU Energy', 'GPUPH'], ['nJ', '24Mticks']):
            data = require(self.delta(a, b, None), 'IOReport delta failed')
            try:
                items = require(self.get(data, self.list_key), 'Missing IOReport channels')
                found = [x for i in range(self.count(items))
                         if self.text(self.name(x := self.item(items, i))) == target]
                require(len(found) == 1 and self.text(self.unit(found[0])) == units,
                        f'Expected one {target} counter in {units}')
                channel = found[0]
                if target == 'GPU Energy':
                    energy = self.scalar(channel, 0)
                    require(energy >= 0, 'Energy counter reset')
                    result.append(energy)
                else:
                    count = self.state_count(channel)
                    require(1 < count < 128, 'Invalid GPUPH count')
                    states = {self.text(self.state_name(channel, j)): self.ticks(channel, j)
                              for j in range(count)}
                    require(len(states) == count and 'OFF' in states and min(states.values()) >= 0
                            and all(re.fullmatch(r'P\d+', n) for n in states if n != 'OFF'),
                            'Unsupported GPUPH states')
                    result.extend([states['OFF'], sum(states.values())])
            finally:
                self.release(data)
                self.release(a)
        return result


def measure(seconds):
    gpu = Counters()
    wall_start = time.time_ns()
    previous = gpu.sample()
    start = last = time.monotonic_ns()
    intervals = max(1, round(4 * seconds))
    samples = []
    for i in range(1, intervals + 1):
        deadline = start + round(1e9 * seconds * i / intervals)
        time.sleep(max(0, (deadline - time.monotonic_ns()) / 1e9))
        current = gpu.sample()
        end = time.monotonic_ns()
        busy = gpu.busy()
        energy, off, ticks = gpu.difference(previous, current)
        samples.append(dict(ms=(end - last) / 1e6, devicePct=busy, energyNJ=energy,
                            offTicks=off, totalTicks=ticks))
        previous, last = current, end
    for item in previous:
        gpu.release(item)
    elapsed = (end - start) / 1e9
    total = sum(row['totalTicks'] for row in samples)
    # GPUPH ticks provide an independent timebase check. Do not silently
    # normalize an unsupported timebase into a plausible percentage.
    require(abs(total / 24e6 - elapsed) <= 0.05 * elapsed, 'GPUPH clock mismatch')
    active = total - sum(row['offTicks'] for row in samples)
    joules = sum(row['energyNJ'] for row in samples) / 1e9
    require(joules > 0 or active == 0, 'Missing GPU energy while active')
    return dict(
        scope='System-wide Apple GPU, including compositor and other processes',
        utilization='AGXAccelerator Device Utilization %, duration-weighted endpoint samples',
        residency='IOReport GPUPH non-OFF fraction, 24Mticks',
        power='IOReport Energy Model / GPU Energy (nJ) delta divided by monotonic seconds',
        startEpochMs=wall_start / 1e6, endEpochMs=(wall_start + end - start) / 1e6,
        elapsedMs=elapsed * 1000,
        gpuBusyPct=sum(r['devicePct'] * r['ms'] for r in samples) / (elapsed * 1000),
        gpuActivePct=100 * active / total,
        gpuJoules=joules, gpuWatts=joules / elapsed,
        samples=samples,
    )


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('seconds', type=float)
    duration = parser.parse_args().seconds
    if not math.isfinite(duration) or not 0.5 <= duration <= 600:
        parser.error('Choose 0.5 to 600 seconds')
    try:
        print(json.dumps(measure(duration), allow_nan=False))
    except (OSError, AttributeError, RuntimeError) as error:
        print(json.dumps(dict(error=str(error), gpuBusyPct=None, gpuActivePct=None,
                              gpuWatts=None, gpuJoules=None, samples=[])))
        raise SystemExit(1)
