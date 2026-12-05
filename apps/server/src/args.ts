/** Command line of the server: `node dist/server.mjs [--dev] [--playground] [--port=3000] [--exit-with-screen] [--parent-pid=<pid>] [--log-file=<path>]`. */
export interface ServerArgs {
  dev: boolean;
  /**
   * The fighter playground for testers is available (`--playground` or `SB_PLAYGROUND=1`; always in `--dev`).
   * Never on a booth server: any phone could then end the round.
   */
  playground: boolean;
  port: number;
  /** Started by the Godot screen: exit when no screen has been connected for a while (see `ScreenWatch`). */
  exitWithScreen: boolean;
  /**
   * Started by the Godot screen: the screen's own process id. The server exits as soon as that process is gone
   * (window closed, stopped from the Godot editor, crashed), without waiting for `exitWithScreen`.
   */
  parentPid: number | undefined;
  /** Also append everything logged to this file (the screen starts the server without a console). */
  logFile: string | undefined;
}

export function parseServerArgs(argv: readonly string[], env: NodeJS.ProcessEnv = process.env): ServerArgs {
  const value = (name: string): string | undefined =>
    argv.find((arg) => arg.startsWith(`--${name}=`))?.slice(name.length + 3) || undefined;
  const port = Number(value('port') ?? env.PORT ?? 3000);
  if (!Number.isInteger(port) || port < 0 || port > 65535) throw new Error(`Bad port: ${value('port') ?? env.PORT}`);
  const parent = Number(value('parent-pid'));
  return {
    dev: argv.includes('--dev'),
    playground: argv.includes('--dev') || argv.includes('--playground') || env.SB_PLAYGROUND === '1',
    port,
    exitWithScreen: argv.includes('--exit-with-screen'),
    parentPid: Number.isInteger(parent) && parent > 0 ? parent : undefined,
    logFile: value('log-file'),
  };
}
