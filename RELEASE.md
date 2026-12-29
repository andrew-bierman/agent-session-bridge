# Release Checklist

There is no build step: the package ships its TypeScript source and runs on Bun.

- Run `bun run release:check`
- Confirm sanitized fixtures still parse with `bun run fixture:validate`
- Review `docs/HOOKS.md` and `docs/TROUBLESHOOTING.md`
- Verify release notes reflect the latest live validation status
