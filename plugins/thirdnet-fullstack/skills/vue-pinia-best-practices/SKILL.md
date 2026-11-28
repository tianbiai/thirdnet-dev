---
name: vue-pinia-best-practices
description: "Pinia stores, state management patterns, store setup, and reactivity with stores."
version: 1.1.0
license: MIT
author: github.com/vuejs-ai
---

Pinia best practices, common gotchas, and state management patterns.

> **ThirdNet 版本约束**：管理后台模板（`frontend/web/`）用 Pinia 3.x（Vue 3.5）；小程序模板（`frontend/minigram/`）锁定 Pinia 2.x（Vue 3.4）——不要在小程序里用 Pinia 3 专属用法。

### Store Setup
- Getting "getActivePinia was called" error at startup → See [pinia-no-active-pinia-error](references/pinia-no-active-pinia-error.md)
- Setup stores missing state in DevTools or SSR → See [pinia-setup-store-return-all-state](references/pinia-setup-store-return-all-state.md)

### Reactivity
- Store destructuring stops updating UI reactively → See [pinia-store-destructuring-breaks-reactivity](references/pinia-store-destructuring-breaks-reactivity.md)
- Store methods lose context in template calls → See [store-method-binding-parentheses](references/store-method-binding-parentheses.md)

### State Patterns
- Filters reset on refresh or can't be shared → See [state-url-for-ephemeral-filters](references/state-url-for-ephemeral-filters.md)（Admin 模板 CRUD 页除外——useCrudTable 以内存 defaultQuery 管理筛选，不入 URL）
- Building production app without DevTools or conventions → See [state-use-pinia-for-large-apps](references/state-use-pinia-for-large-apps.md)
