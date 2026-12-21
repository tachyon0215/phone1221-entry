// Fastest Phone Normalizer entrypoint. The work lives in a.mjs, a one-pass
// byte scanner with no per-line strings: Node strips types from main.ts on
// every start, so keeping this file to one import and the program in plain
// JavaScript saves that cost on every timed run.
import "./a.mjs";
