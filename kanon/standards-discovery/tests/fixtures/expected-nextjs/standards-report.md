# Standards report: acme/storefront

Read at: READ_AT
Framework: nextjs
Policy warnings: none

## Conventions

| Convention | Evidence | Source | Kanon rule | Effect |
|---|---|---|---|---|
| `tsconfig.json` turns on strict mode | `tsconfig.json:3` "strict" | configured | TYPES-001 | adopt |
| No `loading.tsx` files; a Suspense fallback shows the loading state | `AGENTS.md:5` "Do not add" | written down | DATA-065 | off |
| HTTP calls use axios | `package.json:8` "axios" | configured | AXIOS-001 | adopt |
| Components are named exports, 1 of 1 components | `src/features/orders/components/order-list.tsx:1` "export function OrderList" | pattern in code | STRUCT-009 | adopt |
| `pnpm lint` runs Oxlint and ESLint | `package.json:5` "oxlint && eslint"; `.oxlintrc.json:2` "correctness"; `eslint.config.mjs:1` "eslint-config-next" | configured | none | project-only |

## Silent on

- tooling
- ui-a11y-seo
- design-principles
- access-and-security
- plausible
