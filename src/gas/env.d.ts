// Values injected by scripts/build.mjs. They come from the local config file
// and are never present in the repository.
declare const __NEURONIX_CONFIG__: {
  apiOrigin: string;
  apiBasePath: string;
  authHeader: string;
  authScheme: string;
  /** Feature flag: send holdings for analysis (not offered by the API yet) */
  holdingsAnalysis: boolean;
};
