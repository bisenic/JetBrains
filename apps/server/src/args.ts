/** Command line of the server: `node dist/server.mjs [--dev] [--port=3000] [--exit-with-screen] [--log-file=<path>]`. */
export interface ServerArgs {
  dev: boolean;
  port: number;
  /** Started by the Godot screen: exit when no screen has been connected for a while (see `ScreenWatch`). */
  exitWithScreen: boolean;
  /** Also append everything logged to this file (the screen starts the server without a console). */
  logFile: string | undefined;
}

export function parseServerArgs(argv: readonly string[], env: NodeJS.ProcessEnv = process.env): ServerArgs {
  const value = (name: string): string | undefined =>
    argv.find((arg) => arg.startsWith(`--${name}=`))?.slice(name.length + 3) || undefined;
  const port = Number(value('port') ?? env.PORT ?? 3000);
  if (!Number.isInteger(port) || port < 0 || port > 65535) throw new Error(`Bad port: ${value('port') ?? env.PORT}`);
  return {
    dev: argv.includes('--dev'),
    port,
    exitWithScreen: argv.includes('--exit-with-screen'),
    logFile: value('log-file'),
  };
}
