# 项目预置自定义字典（幂等种子）

自定义字典默认由运营在「字典管理」页手建，后端不写代码。项目要**预置**一个自定义字典时（下拉一启动就得有值、部署到新环境不能靠人手点一遍），用种子写入。它与枚举字典的启动同步（`SystemEnumDictSync`）是两回事：那个只管 `dict_source=0` 的枚举字典，自定义字典没有任何自动同步。

## 写法

放在业务种子里（`Admin/{ProjectName}.Admin.Database/` 下，与 `SeedData.cs` 并列），在 `Program.cs` 的 `InitializeScopeCatalogTableAsync()` 之后、`RunAsync()` 之前调用——与其他业务种子同一挂载点。

```csharp
// {ProjectName}.Admin.Database/MeetingDictSeed.cs
// 预置自定义字典「会议室类型」：类型行与数据行缺则补、有了不动（运营改过的标签、排序保留）
public static class MeetingDictSeed
{
    private const string DictType = "meeting_room_type";

    private static readonly (string Value, string Label)[] Items =
    [
        ("small", "小会议室"),
        ("large", "大会议室"),
        ("training", "培训室"),
    ];

    public static async Task EnsureAsync(IDbContextFactory<AdminDbContext> dbFactory, DictCache dictCache)
    {
        await using var db = await dbFactory.CreateDbContextAsync();
        var changed = false;

        // 类型行：dict_source 必须显式写 1（列没有默认值；0 是枚举字典，归启动同步管）
        if (!await db.SysDictTypes.AnyAsync(t => t.dict_type == DictType))
        {
            db.SysDictTypes.Add(new SysDictTypeModel
            {
                dict_name = "会议室类型", dict_type = DictType, dict_source = 1,
                status = StatusEnum.Normal, created_by = "system", created_time = DateTime.UtcNow,
            });
            changed = true;
        }

        // 数据行：按 dict_value 判存在，已有的不覆盖；新项的 dict_sort 接在现有最大序号之后
        var existing = await db.SysDictDatas
            .Where(d => d.dict_type == DictType).Select(d => new { d.dict_value, d.dict_sort }).ToListAsync();
        var nextSort = existing.Select(d => d.dict_sort).DefaultIfEmpty(0).Max() + 1;
        foreach (var (value, label) in Items)
        {
            if (existing.Any(d => d.dict_value == value)) continue;
            db.SysDictDatas.Add(new SysDictDataModel
            {
                dict_type = DictType, dict_value = value, dict_label = label, dict_sort = nextSort++,
                status = StatusEnum.Normal, created_by = "system", created_time = DateTime.UtcNow,
            });
            changed = true;
        }

        if (changed)
        {
            await db.SaveChangesAsync();
            // 字典读穿缓存（TTL 24h）：写完必须失效，重启前的缓存里没有新项
            await dictCache.RemoveDictData(DictType);
        }
    }
}
```

调用（`DictCache` 是单例，启动期可直接解析）：

```csharp
// Program.cs：全部 Initialize*Async 之后、RunAsync() 之前
await MeetingDictSeed.EnsureAsync(
    host.Services.GetRequiredService<IDbContextFactory<AdminDbContext>>(),
    host.Services.GetRequiredService<DictCache>());
```

## 边界

- **只补不覆盖、不删**：类型行、数据行都按存在性判断，运营在管理页改过的标签、排序、启停状态保留不动。种子不是「对账」，不把数据行改回代码里的样子。
- **运营删掉的种子项，重启会补回**：要让某项下线，用管理页的「禁用」而不是删除，或从代码的 `Items` 里去掉它。
- **运营手工加的项不受影响**：不在 `Items` 里的行种子不碰。以后给 `Items` 追加预置项时它排在已有项之后（`dict_sort` 接着排），要调顺序由运营在管理页做。
- **只在真的写了数据时失效一次缓存**：重启重放时什么都没缺，不写库也不删缓存。
- **值被业务数据引用后不要改**：`dict_value` 是存储值（`string` 列），改它等于改存量数据——要换值走「加新项 + 禁用旧项」。
- **与枚举字典的分工不变**：需要业务判断（`switch`、流程分支）的用枚举字典（`[SystemDict]`）；纯展示、运营要自己增删的选项才用自定义字典（见正文「决策准则」）。
