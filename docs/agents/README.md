# 查仓库结构

[仓库地图](repo-map.md)列出入口和静态引用。修改前核对当前源码和测试。产品边界与权限以项目约定为准。手写说明放在批注区。

维护者将 `CTX_KIT` 指向本地的上下文治理包，在项目根目录执行以下命令。

```bash
python3 "$CTX_KIT/bin/ctx" map --root . --out docs/agents
python3 "$CTX_KIT/bin/ctx" drift --root . --strict
```

`repo-map.json` 记录扫描范围与内容指纹。更新后检查差异，保留人工批注和同目录的其他资料。
