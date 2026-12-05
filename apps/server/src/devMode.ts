/**
 * Developer mode: THE switch. While true, every server (also one started without `--dev`) has the dev sandbox:
 * each phone shows the round "D" button, which drops it into a never-ending round with practice dummies
 * (see `game/playground.ts`). Set it to false before the booth: there any phone could end the real round.
 */
export const DEV_MODE = true;
