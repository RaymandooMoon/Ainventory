// The résumé page loads the gold thread ball as a plain script, the home page as a module. Both come from src/shared/threadBall.js.
export const classicThreadBall = (source) =>
  source
    .replace(/^(\/\*[\s\S]*?\*\/\n)\/\* The source\.[^\n]*\n/, '$1/* Made from src/shared/threadBall.js by scripts/ceo-3d/build.mjs. */\n(()=>{\n')
    .replace(/\nexport\{([^}]*)\};\n$/, '\nwindow.THREAD_BALL={$1};\n})();\n');
