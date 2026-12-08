# cuoti

问卷式表单，填完导出 PDF。

线上地址：https://phil0215.github.io/cuoti/

## 文件分工

| 文件 | 作用 |
| --- | --- |
| `index.html` | 页面骨架，一般不用动 |
| `config.js` | **题目都在这里**，改这个就行 |
| `app.js` | 填表、上传图片、导出的逻辑 |
| `styles.css` | 屏幕上的样式 |
| `print.css` | **导出 PDF 的版式**，样板来了主要改这里 |

## 加问题

打开 `config.js`，往 `sections[].questions[]` 里加对象：

```js
{
  id: "q5",                       // 唯一，用来存答案，别和别的重复
  type: "text",                   // text 单行 / textarea 多行 / images 图片
  label: "问题文字",
  placeholder: "提示语",
  rows: 3,                        // 仅 textarea：默认几行高
  max: 6                          // 仅 images：最多几张图
}
```

## 导出

点「导出 PDF」会调起浏览器打印面板，选「另存为 PDF」→ 保存。
建议在面板里把「页眉和页脚」的勾去掉，不然 PDF 每页会多出网址和日期。

## 数据

只存在本机浏览器的 localStorage，刷新不丢，换设备不同步。点「清空」会清掉本地存档。