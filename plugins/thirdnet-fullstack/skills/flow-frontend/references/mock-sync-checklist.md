# 新增模块的 Mock 同步清单（管理后台工程 `frontend/web/`）

E2E 只跑 Real 模式，Mock 层的问题（新模块没路由、下拉为空）只能在「Mock 下验证」这步自查：先按下面三处同步，再逐页打开确认。

| # | 同步什么 | 模板文件（`src/mock/data/manager/`） | 缺了会怎样 |
|---|---|---|---|
| ① | 模块用到的枚举字典 / 自定义字典 | `dict.ts` 的类型列表 + 数据列表 | 筛选、表单下拉为空，必填下拉没法选 |
| ② | 菜单——**两份数据源都要加** | `menu.ts` 的 `mockMenuList`（`MenuItem[]`，菜单管理页读）；`auth.ts` 的 `mockMenuTree`（`MenuViewItem[]`，`mockCurrentUser.menus` 引用它，侧边栏与动态路由读） | 页面没有路由，访问 `/模块/页面` 直接 `No match` |

页面里的下拉数据不在 Mock 文件里补——一律走接口（`useDict` / 业务接口），不写死选项。

**写法**——模板文件归模板所有，改动最小化：项目自有文件 + 模板文件列表末尾展开。

- `{module}-dict.ts` 导出 `{module}DictTypes` / `{module}DictData`，`dict.ts` 两个列表末尾各 `...` 展开；id 续接模板文件里已有的号段（数据 id 沿用模板「类型 id × 100 + 序号」的规律）。
- `{module}-menu.ts` 一份定义导出两个投影：`MenuItem[]` 给 `menu.ts` 末尾展开；`MenuViewItem[]`（剥掉 `created_time` / `remark`，与 `auth.ts` 的 `toMenuTree` 同法）给 `auth.ts` 的 `mockMenuTree` 展开。`path`、`component`、权限标识与后端 `MenuSync` 逐字一致。
- 模板文件里只加一行 `import` 和一处展开，既有条目一字不动。

**验证**：`VITE_MOCK_ENABLED=true` 起 dev 服务器并登录后逐页核对——路由能渲染（深链接先报一次 `No match` 再放行是模板基线）、下拉都有选项、必填下拉能选中并提交；不过就回到上面核对。
