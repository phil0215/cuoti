# 错题本

SAT 错题整理与重做的静态站点，托管在 GitHub Pages。

网址：https://phil0215.github.io/cuoti/

## 文件

- `index.html` — 首页
- `start.html` — 刷题页，题目数据在文件底部 `QUESTIONS` 数组里
- `README.md` — 就是这份说明

## 加题

打开 `start.html`，找到 `const QUESTIONS = [...]`，往里加对象即可：

```js
{
  tag: "SAT Math · Algebra",        // 小标签，可留空字符串
  stem: "题干文字",                  // 用 \n 换行
  choices: ["A 选项", "B 选项", "C 选项", "D 选项"],
  answer: 0,                         // 正确项下标：0=A, 1=B, 2=C, 3=D
  explain: "解析文字，可留空"
}
```

## 部署

推到 `main` 分支就自动更新，几十秒后线上生效（可能要强制刷新一下缓存）。