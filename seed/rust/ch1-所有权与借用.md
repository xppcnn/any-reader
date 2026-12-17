---
title: 所有权与借用
date: 2026-02-18
tags: [Rust]
---

# 所有权与借用

Rust 通过所有权规则在编译期保证内存安全：每个值有唯一所有者，所有者离开作用域时值被释放。

```rust
fn main() {
    let s = String::from("hello");
    let len = calculate_length(&s); // 借用而不是移动
    println!("{s} has length {len}");
}

fn calculate_length(s: &String) -> usize {
    s.len()
}
```

![所有权移动示意图](./ownership.svg)

下一章：[生命周期](./ch2-生命周期.md)
