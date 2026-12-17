---
title: Raft 共识算法：提交索引与日志复制
date: 2026-03-14
tags: [分布式系统, Raft]
description: 整理 Raft 的多数派提交规则、日志复制流程与边界情况。
---

# Raft 共识算法：提交索引与日志复制

Raft 把共识问题拆成三个相对独立的子问题：**领导选举**、**日志复制**与**安全性**。只要一条日志条目被副本集合中的多数派接受，它就可以被标记为已提交。

## 多数派与提交索引

设集群规模为 $N$，能推进提交的法定人数为 $Q = \lfloor N / 2 \rfloor + 1$。Leader 维护每个节点的 $\mathrm{matchIndex}_j$，并取满足条件的最大索引：

$$
\mathrm{commitIndex} = \max \{ i \mid |\{ j : \mathrm{matchIndex}_j \ge i \}| > N / 2 \}
$$

这个定义带来一个直接推论：只要一条日志在当前任期被复制到多数派，它就必然出现在之后任意一届 Leader 的日志中。

> 安全性约束：Leader 只能直接提交**当前任期**的日志条目，不能通过统计旧任期日志的副本数来推断已提交。

## 日志复制的时序

下面的流程图来自文档中的 ` ```mermaid ` 代码块，仅在页面包含 Mermaid 块时才会按需加载渲染引擎。

```mermaid
flowchart LR
  Client -->|AppendEntries| Leader
  Leader -->|复制日志| F2
  Leader -->|复制日志| F3
  Leader -->|复制日志| F4
  F2 -->|ACK| Leader
  F3 -->|ACK| Leader
  F4 -->|ACK| Leader
```

![Raft 角色状态转换（相对路径图片）](../assets/raft-roles.svg)

<!-- 原始 HTML 图片同样会被重写为同源 /api/file 代理地址 -->
<img src="../assets/图 1 (100%).svg" alt="带空格与百分号的文件名" width="520" />

## 日志复制边界情况

```go
// 仅当存在 N/2+1 个 matchIndex >= N 时推进 commitIndex
func (rf *Raft) advanceCommit() {
    for N := rf.lastApplied + 1; N <= rf.lastLogIndex(); N++ {
        if rf.log[N].Term != rf.currentTerm {
            continue // 安全性：只提交当前任期的条目
        }
        if rf.quorumMatch(N) {
            rf.commitIndex = N
        }
    }
}
```

| 状态 | 触发条件 | 持久化字段 |
| --- | --- | --- |
| Follower | 启动或收到更高任期 | `currentTerm` / `votedFor` / `log` |
| Candidate | 选举超时 | 同上 |
| Leader | 获得多数票 | 同上 |

## 延伸阅读

- [两阶段提交与三阶段提交](./01-两阶段提交与三阶段提交.md)
- [日志压缩：快照](./03-日志压缩.md#快照)
- [Rust 笔记：所有权与借用](../rust/ch1-所有权与借用.md)
- [论文原文 raft-extended.pdf](../files/raft-extended.pdf)
- [配置文件样例](../config/wrangler.sample.jsonc)
- 外部链接：[Raft 官方网站](https://raft.github.io/)

- [x] 相对 `./` 与 `../` 图片重写
- [x] 相对 `.md` 互链与页内锚点
