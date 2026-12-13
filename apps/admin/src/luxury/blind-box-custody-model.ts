export type Rotation={id:string;status:string;revision:number;exchangeAt:string;handoverLocation:string;receivedAt:string|null;timely:boolean|null};
export type Custody={exchangeBooked?:boolean;id:string;orderId:string;allocationId:string;vin:string;deliveredAt:string;returnedAt:string|null;segmentEndAt:string;rotationDueAt:string;
 noticeDueAt:string|null;rotation:Rotation|null};

export function beijingField(instant:string){
 return new Date(Date.parse(instant)+8*3600000).toISOString().slice(0,-1);
}
export function beijingInstant(input:string){
 if(!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(:\d{2}(\.\d{1,3})?)?$/.test(input))throw Error('请选择有效的北京时间');
 return new Date(input+'+08:00').toISOString();
}
export function rotationNoticeLabel(rotation:Pick<Rotation,'status'|'receivedAt'|'timely'>|null){
 if(!rotation)return '待安排';
 if(rotation.status==='CANCELLED')return '轮换已取消';
 if(!rotation.receivedAt)return '已安排 · 待客户接收';
 return rotation.timely?'已接收 · 符合通知时限':'已接收 · 未满足提前通知时限';
}
