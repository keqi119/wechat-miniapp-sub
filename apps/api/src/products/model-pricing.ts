import { ensure } from '../common/errors';

type PricingFamily = { id: string; luxuryPricingModelId?: string | null };
type PricingInput = {
  businessKind?: string | null;
  modelDefinitionIds: string[];
  vehicleIds: string[];
  scarceVehicle?: boolean | null;
};
const activePricingStates = ['DRAFT', 'PUBLISHED', 'SUSPENDED'];

/** A model belongs to one pricing family. Scope checks also cover legacy rows
 * that could not be registered during the migration because their scope was ambiguous.
 */
export async function mainCarPricingModel(tx: any, family: PricingFamily | null, input: PricingInput) {
  if (input.businessKind !== 'LUXURY_MAINCAR') {
    ensure(!family?.luxuryPricingModelId, 409, 'LUXURY_PRICING_MODEL_IMMUTABLE', '已登记的豪车车型定价须在原定价产品内维护');
    return undefined;
  }
  const ids=input.modelDefinitionIds;
  ensure(ids.length>0&&new Set(ids).size===ids.length,400,'LUXURY_PRICING_MODEL_REQUIRED','请选择一个车型及其适用年款');
  ensure(typeof input.scarceVehicle === 'boolean', 400, 'LUXURY_PRICING_SCARCITY_REQUIRED', '请为本版选择正常车型或稀缺车型');
  const modelId = input.modelDefinitionIds[0];
  ensure(!family?.luxuryPricingModelId || family.luxuryPricingModelId === modelId,
    409, 'LUXURY_PRICING_MODEL_IMMUTABLE', '此定价产品已关联车型，更改其他车型请使用对应车型的定价产品');

  // Serialize writes for this concrete model. The unique index protects the lock
  // boundary as well, including requests whose Serializable snapshot predates a competing registration.
  for(const id of [...ids].sort())await tx.$queryRaw`SELECT id FROM "ModelDefinition" WHERE id=${id} FOR UPDATE`;
  const model = await tx.modelDefinition.findUnique({ where: { id: modelId }, select: { id: true, modelYear: true,brand:true,name:true } });
  ensure(model, 409, 'LUXURY_PRICING_MODEL_REQUIRED', '请选择已登记的具体车型及年款');
  if(ids.length>1){
    const siblings=await tx.modelDefinition.findMany({where:{id:{in:ids},brand:model.brand,name:model.name},select:{modelYear:true}});
    ensure(siblings.length===ids.length&&new Set(siblings.map((m:{modelYear:number})=>m.modelYear)).size===ids.length&&
      siblings.every((m:{modelYear:number})=>Number.isInteger(m.modelYear)&&m.modelYear>=1900&&m.modelYear<=2100),
      400,'LUXURY_PRICING_MODEL_REQUIRED','同一定价只能覆盖同品牌、同车型的不同已登记年款');
  }
  if (family && !family.luxuryPricingModelId) {
    const history = await tx.productVersion.findMany({
      where: { productId: family.id },
      select: { businessKind: true, modelDefinitionIds: true },
    });
    ensure(history.length > 0 && history.every((version: PricingInput) =>
      version.businessKind === 'LUXURY_MAINCAR' && version.modelDefinitionIds.length === 1 && version.modelDefinitionIds[0] === modelId),
    409, 'LUXURY_PRICING_LEGACY_SCOPE', '历史版本的产品类型或车型范围不一致，请先核对，保留原版本');
  }
  for(const id of ids){
    const registered=await tx.product.findUnique({where:{luxuryPricingModelId:id},select:{id:true}});
    ensure(!registered||registered.id===family?.id,409,'LUXURY_PRICING_MODEL_CONFLICT','所选年款已有豪车定价产品，请进入原产品追加版本');
  }
  const competing = await tx.productVersion.findFirst({
    where: {
      businessKind: 'LUXURY_MAINCAR', status: { in: activePricingStates }, modelDefinitionIds: { hasSome: ids },
      // A registered family defines its live model. Older versions in that
      // family can still hold other models from before the registration.
      product: { luxuryPricingModelId: null },
      ...(family ? { productId: { not: family.id } } : {}),
    },
    select: { id: true },
  });
  ensure(!competing, 409, 'LUXURY_PRICING_MODEL_CONFLICT', '该车型已被其他豪车定价产品覆盖，请先核对历史产品');
  const overlapWhere={businessKind:'LUXURY_MAINCAR',scarceVehicle:{not:null},modelDefinitionIds:{hasSome:ids},product:{luxuryPricingModelId:{not:null}},...(family?{productId:{not:family.id}}:{})};
  if(await tx.productVersion.findFirst({where:overlapWhere,select:{id:true}})){
    const others=await tx.product.findMany({where:{versions:{some:overlapWhere}},select:{luxuryPricingModelId:true,versions:{
      where:{businessKind:'LUXURY_MAINCAR'},orderBy:{version:'desc'},select:{status:true,modelDefinitionIds:true,scarceVehicle:true},
    }}});
    const covers=(v:any,anchor:string)=>v&&typeof v.scarceVehicle==='boolean'&&v.modelDefinitionIds[0]===anchor&&v.modelDefinitionIds.some((id:string)=>ids.includes(id));
    for(const other of others){
      const issued=other.versions.find((v:any)=>issuedPriceStatuses.includes(v.status));
      ensure(!other.versions.some((v:any)=>v.status==='DRAFT'&&covers(v,other.luxuryPricingModelId))&&
        !(issued&&['PUBLISHED','SUSPENDED'].includes(issued.status)&&covers(issued,other.luxuryPricingModelId)),
        409,'LUXURY_PRICING_MODEL_CONFLICT','所选年款已由另一份定价覆盖');
    }
  }
  ensure(Number.isInteger(model.modelYear) && model.modelYear >= 1900 && model.modelYear <= 2100,
    409, 'LUXURY_PRICING_MODEL_YEAR_REQUIRED', '请先在车型档案登记明确年款，再设置此车型定价');
  if (input.vehicleIds.length) {
    const count = await tx.vehicle.count({ where: { id: { in: input.vehicleIds }, modelDefinitionId: {in:ids} } });
    ensure(count === input.vehicleIds.length, 409, 'LUXURY_PRICING_VEHICLE_MODEL_MISMATCH', '已选择的车辆须属于本版定价车型');
  }
  return modelId;
}

export async function registerExistingMainCarFamily(tx: any, family: PricingFamily, modelId: string) {
  if (family.luxuryPricingModelId) return;
  const registered = await tx.product.updateMany({
    where: { id: family.id, luxuryPricingModelId: null }, data: { luxuryPricingModelId: modelId, revision: { increment: 1 } },
  });
  ensure(registered.count === 1, 409, 'REVISION_CONFLICT', '车型定价已更新，请刷新');
}

const issuedPriceStatuses = ['PUBLISHED', 'SUSPENDED', 'RETIRED'];
type PricingVersion = { id: string; version: number; status: string; businessKind?: string | null };

// Default selection only. Suspending the newest version must not switch the storefront to an older one.
export function currentLuxuryPricingVersionId(versions: PricingVersion[]) {
  const mostRecent = versions.reduce<PricingVersion | undefined>((latest, version) =>
    version.businessKind === 'LUXURY_MAINCAR' && issuedPriceStatuses.includes(version.status) &&
    (!latest || version.version > latest.version) ? version : latest, undefined);
  return mostRecent?.status === 'PUBLISHED' ? mostRecent.id : null;
}

type PricingSource = Pick<PricingInput, 'modelDefinitionIds' | 'scarceVehicle'> & { id: string; productId: string };

function readPricingFamily(tx: any, productId: string): Promise<Pick<PricingFamily, 'luxuryPricingModelId'> | null> {
  return tx.product.findUnique({ where: { id: productId }, select: { luxuryPricingModelId: true } });
}

function priceMatchesRegisteredModel(row: PricingSource, modelId: string) {
  return row.modelDefinitionIds[0] === modelId;
}

// Re-read the exact version the offer references, including its family. A higher version
// can be issued without suspending any previously enabled prices.
async function matchesEnabledPrice(tx: any, row: PricingSource) {
  const selected = await tx.productVersion.findFirst({
    where: { id: row.id, productId: row.productId, businessKind: 'LUXURY_MAINCAR', status: 'PUBLISHED' },
    select: { id: true, status: true },
  });
  return !!selected && selected.id === row.id && selected.status === 'PUBLISHED';
}

/** A published offer retains its enabled price. Unregistered legacy sources are read-only. */
export async function isCurrentPublishedLuxuryPricingVersion(tx: any, row: (PricingSource & { status: string }) | null) {
  if (row?.status !== 'PUBLISHED') return false;
  const family = await readPricingFamily(tx, row.productId);
  if (!family) return false;
  if (!family.luxuryPricingModelId) return true;
  return priceMatchesRegisteredModel(row, family.luxuryPricingModelId) && await matchesEnabledPrice(tx, row);
}

/** Preparing or publishing requires an explicitly selected, registered and enabled price. */
export async function requireCurrentLuxuryPricingVersion(tx: any, row: PricingSource) {
  const family = await readPricingFamily(tx, row.productId);
  ensure(family?.luxuryPricingModelId,
    409, 'LUXURY_PRICING_LEGACY_SCOPE', '此历史来源尚未登记为单车型定价，请先在豪车产品仓库核对并发布当前车型定价');
  ensure(typeof row.scarceVehicle === 'boolean',
    409, 'LUXURY_PRICING_SCARCITY_REQUIRED', '请追加当前车型定价版本，明确正常或稀缺后发布');
  ensure(priceMatchesRegisteredModel(row, family.luxuryPricingModelId),
    409, 'LUXURY_PRICING_LEGACY_SCOPE', '当前定价版本与登记车型不一致，请先核对');
  ensure(await matchesEnabledPrice(tx, row),
    409, 'LUXURY_PRICING_NOT_CURRENT', '该定价版本未启用，请核对版本状态后再操作');
}
