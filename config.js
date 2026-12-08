/* ============================================================
   配置文件 —— 这里定义表单长什么样
   改这一个文件就能换题目、换分组、换标题，不用碰其他文件
   ============================================================ */

const FORM = {
  title: "cuoti",
  subtitle: "填完点右下角「导出 PDF」",

  // 导出时在右上角打日期，不需要就改成 false
  showDate: true,

  sections: [
    {
      title: "第一部分",
      questions: [
        {
          id: "q1",
          type: "text",
          label: "单行填空示例",
          placeholder: "在这里打字……"
        },
        {
          id: "q2",
          type: "textarea",
          label: "多行填空示例",
          rows: 3,
          placeholder: "可以换行，Ctrl+Enter 也能换行"
        },
        {
          id: "q3",
          type: "images",
          label: "需要配图的问题示例",
          hint: "点击上传、拖进来，或者 Ctrl+V 直接粘贴截图",
          max: 6
        }
      ]
    },
    {
      title: "第二部分",
      questions: [
        {
          id: "q4",
          type: "textarea",
          label: "再来一个多行问题",
          rows: 2,
          placeholder: "……"
        }
      ]
    }
  ]
};

/* 问题类型说明
   type: "text"      单行输入
   type: "textarea"  多行输入，rows 控制默认高度
   type: "images"    图片上传，max 控制最多几张
   id 必须唯一，用来存答案，改了会丢旧数据
*/