// hls.js/light ships no types of its own; it has the same API as hls.js.
declare module 'hls.js/light' {
  export * from 'hls.js';
  export { default } from 'hls.js';
}
