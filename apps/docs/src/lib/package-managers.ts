/** The package managers offered wherever a command is shown: how each one installs a package and runs one. */
const commands = {
  npm: ["npm install", "npx"],
  pnpm: ["pnpm add", "pnpm dlx"],
  bun: ["bun add", "bunx"],
}

export const packageManagers = Object.entries(commands).map(([name, [install, run]]) => ({
  name,
  /** Converts a command written for npm. */
  command: (npm: string) => npm.replace(/^npm install\b/gm, install!).replace(/^npx\b/gm, run!),
}))

/** The key under which the browser remembers the choice, for all pages. */
export const packageManagerGroup = "package-manager"
