// The directory does not initialize WebGL, load models or start an experiment.
/// <reference types="vite/client" />
if (import.meta.env.VITE_CLASSROOM_TEST === '1' && location.pathname === '/' && !location.search) {
  history.replaceState(null, '', '?lab=studio&bench=1');
}
const params = new URLSearchParams(location.search);
if (params.get('lab') === 'studio' && !params.get('exp')) {
  void import('./studio/directory');
} else {
  void import('./main');
}
