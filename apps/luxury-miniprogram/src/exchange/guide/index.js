// Public reading only. No customer data, payment action or inventory lookup.
const chapters=[
 {
  key:'rotate',tab:'正常轮换',photo:'/assets/drive/river.jpg',title:'同一台车，最长 30 天',
  intro:'按套餐价使用同一台车，从实际交车时刻起，最长连续使用 720 小时。',
  titleA:'至少提前 72 小时',bodyA:'你会收到轮换通知。按通知从原套餐的可用车辆中抽取、确认，再按约交还原车、接收下一台。可能抽到同款的另一台车。',
  titleB:'正常轮换首次抽取免费',bodyB:'无需支付指定费和换用服务费，约定的交接与正常运输由出租方承担。另改地点产生的额外运输费需事先确认。',
  example:'1 月 1 日上午 10 点交车，满 720 小时是 1 月 31 日上午 10 点。仅点击确认不会重新计时。交还原车、实际接收另一台车后，新车从交付时起计时，服务月和里程额度不变。',
  note:'轮换时请以通知中的实际交接安排为准。'
 },
 {
  key:'specify',tab:'指定换车',photo:'/assets/drive/openair.jpg',title:'为短途选一台车',
  intro:'一次可指定 3 至 14 天，每天按完整的 24 小时计算。可跨车池选择，以对应时段有车为准。',
  titleA:'每天 999 元',bodyA:'在换车页选择车型和用车时间。预约须经确认，相关费用提前支付。',
  titleB:'每次服务费 800 元',bodyB:'一次包含换出、换回两次交接。付款前单列服务费。如有运输费用，按事先确认的方案执行。',
  example:'指定 3 天的费用为 2,997 元，加上 800 元服务费，合计 3,797 元。示例不含运输等另行确认的费用。',
  note:'确认前请核对车型、交接时间、各项费用及取消规则。'
 },
 {
  key:'retain',tab:'留用原车',photo:'/assets/drive/brick.jpg',title:'想再开几天',
  intro:'可申请在原订阅期内继续使用这台车。需要先核对车辆档期，再确认具体的留用时段。',
  titleA:'确认后再留用',bodyA:'申请或表示愿意付款都不能替代有效确认。留用不会自动延长本段用车时间或合同期限。',
  titleB:'按实际分钟计算',bodyB:'套餐月费照常计算。附加租金按每天 999 元折算至分钟，从留用开始计费，合计四舍五入到分。',
  example:'经确认留用 2 小时，附加租金为 999 元 × 120 分钟 ÷ 1,440 分钟，共 83.25 元。',
  note:'留用期满仍需按约归还。未经许可超期占用的责任按合同另行核定。'
 }
];
Page({
 data:{article:chapters[0],tabs:chapters.map(({key,tab,photo})=>({key,tab,photo})),missing:{}},
 choose(e){
  const row=chapters.find(item=>item.key===e?.currentTarget?.dataset?.key);
  if(row&&row!==this.data.article)this.setData({article:row});
 },
 failed(e){
  const key=e?.currentTarget?.dataset?.key;
  if(chapters.some(c=>c.key===key))this.setData({missing:{...this.data.missing,[key]:true}});
 }
});
