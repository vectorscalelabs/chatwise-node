# Contributing

You need Node.js 22 or later.

```bash
npm ci
npm run check
```

`npm run check` is what CI runs: the generated types are current, lint, types, the tests, and the packed package installs and imports.

| Command | What it does |
| --- | --- |
| `npm test` | Builds the package and runs the tests against it. `npm test -- webhooks` runs only `test/webhooks.test.ts`. |
| `npm run spec:update` | Copies the [public specification](https://chatwise.so/docs/openapi.json) into `spec/` and generates the types. |
| `npm run generate` | Generates `src/generated/types.ts` from `spec/openapi.json`. Don't edit that file. |
| `npm run check:package` | Packs the package, installs it elsewhere, and uses it from ES modules, CommonJS and TypeScript. |

- **The client is written by hand** in `src/resources`, one method for each operation of the specification. A test fails until a new operation has a method, its scopes are in its description and in the README, and a snippet or example calls it.
- **No dependencies.** The package uses Node's `crypto` and the global `fetch`.
- **Never retry what can't be repeated.** Only reads, and routes that recognize a repeat, are retried after a 5xx or a network error.
- **The README and `examples/` are tests.** Every block is compiled and run.
- **Use made-up data.** No real keys, secrets, phone numbers or messages, in code, tests or issues. The test signing secrets say in base64 that they are made up.
- **Every channel the API serves, the same.** When the specification gains a channel, a field, a filter or an operation, the next release follows it: the generated types, the methods and their comments, the README, the examples and the changelog. The "Public spec" workflow (`.github/workflows/spec.yml`) opens a pull request for a changed specification each Monday and when run by hand; it adds no methods or words, so finish it before you release.
- To release a version, see [RELEASING.md](RELEASING.md).
