import {useCallback, useState} from 'react';
import {api, can, type Page} from '../core';
import {type Goods} from '../goods-model';
import {goodsAppDisplayView} from '../goods-app-display-model';
import {supplyHref} from '../vehicle-supply-model';
import {GuidanceLink, resourceHref} from '../guidance-link';
import {checkedCatalogReadiness} from '../vehicle-catalog-model';
import {checkPublishReadiness, publicationCheckHref} from '../vehicle-publish-readiness-model';
import {carLabel, type Car, type Product} from './models';
import {Pager, ReadState, useRead} from './workspace';
import {ModelStock} from './model-stock';
import './product-stock-step.css';

type Partner = {id: string; name: string};
type StockCar = Car & {
  status: string;
  catalogPublished?: boolean;
  cooperationOwner?: Partner | null;
  cooperationRegistration?: {status: 'PENDING_AGREEMENT' | 'CONFLICT'; owners: Partner[]} | null;
};
type Props = {source: Product; refreshVersion: number; offerVersionId?:string; references?:{id:string;title:string;version:number;status:string}[]; vehicleIds?: readonly string[]};
type Gap = {message: string; label: string; href: string};
const vehicleStates: Record<string, string> = {
  DRAFT: '车辆待激活',
  PUBLISHED: '车辆已激活',
  UNPUBLISHED: '车辆已停用',
  IN_USE: '车辆已占用',
  RESERVED: '车辆已预留',
};

async function readStockDirectory<T extends {id: string}>(path: string, query: URLSearchParams, permission: string, signal?: AbortSignal) {
  const rows = new Map<string, T>();
  let total: number | undefined;
  const limit = 100;
  for (let page = 1; page <= limit; page++) {
    const params = new URLSearchParams(query);
    params.set('page', String(page));
    params.set('pageSize', String(limit));
    const result = await api.request<Page<T>>(path + '?' + params, {permission, signal});
    if (!Array.isArray(result?.items) || !Number.isSafeInteger(result.total) || result.total < 0
      || result.page !== page || result.pageSize !== limit || result.items.length > limit
      || (total !== undefined && result.total !== total)) break;
    total = result.total;
    for (const row of result.items) {
      if (!row?.id || rows.has(row.id)) throw new Error('车辆或方案记录重复，请重新读取。');
      rows.set(row.id, row);
    }
    if (rows.size === total) return [...rows.values()];
    if (rows.size > total || !result.items.length) break;
  }
  throw new Error('车辆或方案列表未完整读取，请刷新核对。');
}

function listingHref(vehicleId: string, versionId: string) {
  return supplyHref(vehicleId,'LUXURY_MAINCAR',versionId);
}

export function ProductStockStep(props: Props) {
  const user = api.session?.user;
  if (props.source.configurationVersion===3 && props.source.businessKind==='LUXURY_MAINCAR' && (props.references||props.offerVersionId)) {
    if (!can(user?.permissions || [], 'vehicles.read')) return <p>当前账号无权查看车辆档案。</p>;
    if (!['ADMIN','OPERATIONS'].includes(user?.role||'')||!['goods','luxury','products'].every(p=>can(user?.permissions||[],p+'.read')))
      return <p>当前账号无权核对全部履约条件。</p>;
    return <ModelStock key={props.source.id} priceId={props.source.id} references={props.references} offerVersionId={props.offerVersionId} refreshVersion={props.refreshVersion}/>;
  }
  if (props.source.status !== 'PUBLISHED' || props.source.businessKind !== 'LUXURY_MAINCAR') {
    return <p>请先发布此车型定价，再配置履约车辆。</p>;
  }
  if (!can(user?.permissions || [], 'vehicles.read')) return <p>当前账号无权查看车辆档案。</p>;
  return <StockDirectory key={props.source.id} {...props} canInspect={can(user?.permissions || [], 'goods.read')}/>;
}

function StockDirectory({source, refreshVersion, vehicleIds = [], canInspect}: Props & {canInspect: boolean}) {
  const [page, setPage] = useState(1);
  const [openedCar, setOpenedCar] = useState<string>();
  const modelIds = JSON.stringify(source.modelDefinitionIds);
  const scopedIds = JSON.stringify(source.vehicleIds);
  const readDirectory = useCallback(async (signal?: AbortSignal) => {
    const models = new Set<string>(JSON.parse(modelIds));
    const explicit = new Set<string>(JSON.parse(scopedIds));
    const filters = new URLSearchParams();
    if (models.size === 1 && !explicit.size) filters.set('modelDefinitionId', [...models][0]);
    const rows = await readStockDirectory<StockCar>('/admin/vehicles', filters, 'vehicles.read', signal);
    return rows.filter(row => !row.virtualAcceptanceScopeId && (explicit.has(row.id) || models.has(row.modelDefinitionId)));
  }, [modelIds, scopedIds, refreshVersion]);
  const directory = useRead(readDirectory);
  const matches = directory.value;
  const selected = new Set(vehicleIds);
  const pageNumber = Math.max(1, Math.min(page, Math.ceil((matches?.length || 0) / 20)));
  const sorted = matches && [...matches].sort((a, b) => Number(selected.has(b.id)) - Number(selected.has(a.id)));
  const open = sorted?.find(car => car.id === openedCar);
  const missing = matches ? vehicleIds.filter(id => !matches.some(car => car.id === id)) : [];
  return <section className="luxury-stock-step" aria-label="履约车辆">
    <p><strong>{source.name} · 第 {source.version} 版</strong>{matches ? ` · 范围内 ${matches.length} 辆实车` : ''}</p>
    <p className="muted">先为实车启用本版履约方案和共享车源。商品复核时会按承诺车况和租期再次检查所选车辆。</p>
    {!matches ? <ReadState {...directory}/> : !matches.length
      ? <p>暂无适用实车，请在车辆档案核对归属车型。<GuidanceLink href="#vehicles">打开车辆档案</GuidanceLink></p>
      : <ul className="luxury-stock-list">
        {sorted!.slice((pageNumber - 1) * 20, pageNumber * 20).map(car => <li key={car.id}>
          <div className="luxury-stock-row">
            <div><strong>{car.title}</strong><small>{[car.plateNumber, car.vin].filter(Boolean).join(' · ')}</small></div>
            <span>{selected.has(car.id) ? '已选入本商品' : '定价适用车辆'}</span>
            <span>{vehicleStates[car.status] || '车辆状态待核对'}{typeof car.catalogPublished === 'boolean'
              ? ` · 共享车源${car.catalogPublished ? '已启用' : '未启用'}` : ''}</span>
            {open?.id !== car.id && <span>未核验</span>}
            {canInspect ? <button type="button" className="button" aria-expanded={open?.id === car.id}
              onClick={() => setOpenedCar(open?.id === car.id ? undefined : car.id)}>{open?.id === car.id ? '收起履约条件' : '核对本车履约条件'}</button>
              : <GuidanceLink href={listingHref(car.id, source.id)}>管理共享车源</GuidanceLink>}
          </div>
          {open?.id === car.id && <StockDetail key={car.id} car={car} source={source} refreshVersion={refreshVersion}/>}
        </li>)}
      </ul>}
    {missing.length ? <p role="status">商品中有 {missing.length} 辆车未在当前定价范围内，请核对商品选车与定价范围。</p> : null}
    {matches && matches.length > 20 ? <Pager page={pageNumber} total={matches.length} locked={false}
      change={value => {setPage(value); setOpenedCar(undefined);}}/> : null}
  </section>;
}

function StockDetail({car, source, refreshVersion}: {car: StockCar; source: Product; refreshVersion: number}) {
  const load = useCallback(async (signal?: AbortSignal) => {
    const [raw, slots] = await Promise.all([
      api.request<unknown>(`/admin/vehicles/${encodeURIComponent(car.id)}/catalog/readiness`, {permission: 'goods.read', signal}),
      readStockDirectory<Goods>('/admin/goods', new URLSearchParams({vehicleId: car.id}), 'goods.read', signal),
    ]);
    const catalog = checkedCatalogReadiness(raw, car.id);
    const {checks} = checkPublishReadiness({...catalog, ready: catalog.checks.every(check => !check.required || check.passed)}, {vehicleId: car.id, vehicleRevision: car.revision});
    if (slots.some(slot => slot.vehicleId !== car.id || slot.vehicle?.id !== car.id || !slot.productVersionId
      || slot.productVersion?.id !== slot.productVersionId || !slot.subscriptionPlanId || slot.plan?.id !== slot.subscriptionPlanId)) {
      throw new Error('读取的方案与当前车辆不一致，请刷新核对。');
    }
    const matching = slots.filter(slot => slot.productVersionId === source.id && slot.status !== 'REMOVED');
    if (matching.length > 1) throw new Error('本版履约方案存在重复，请刷新核对。');
    return {catalog, checks, slot: matching[0]};
  }, [car.id, car.revision, source.id, refreshVersion]);
  const result = useRead(load);
  const href = listingHref(car.id, source.id);
  if (!result.value) return <div className="luxury-stock-detail">
    <ReadState {...result}/>
    <GuidanceLink href={href}>办理本车履约方案</GuidanceLink>
  </div>;

  const {catalog, checks, slot} = result.value;
  const gaps: Gap[] = [];
  const advice: Record<string, string> = {
    overview: '核对车辆资料', documents: '核对合作方资料', photos: '补车辆照片',
    inspection: '补车况判断', 'battery-baas': '核对电池资料', listing: '核对履约方案',
  };
  for (const check of checks) {
    if (check.required && !check.passed && check.key !== 'PRODUCT') {
      for (const message of check.messages.length ? check.messages : [`${check.label}待补全`]) {
        gaps.push({message, label: advice[check.targetView] || '查看资料', href: check.targetView==='listing'?href:publicationCheckHref(car.id, check.targetView)});
      }
    }
  }
  if (!catalog.vehicleActivated) gaps.push({message: '车辆未激活或当前不可用', label: '查看车辆状态', href: publicationCheckHref(car.id, 'overview')});
  if (!catalog.catalogPublished) gaps.push({message: '共享车源尚未启用', label: '办理共享车源', href});
  if (!slot) gaps.push({message: `缺少本定价第 ${source.version} 版的履约方案`, label: '配置对应方案', href});
  else if (slot.productVersion.businessKind !== 'LUXURY_MAINCAR' || slot.productVersion.status !== 'PUBLISHED') {
    gaps.push({message: '履约方案未关联有效的豪车定价', label: '核对方案来源', href});
  } else if (slot.status !== 'PUBLISHED' || !slot.visible) {
    gaps.push({message: slot.status !== 'PUBLISHED' ? '本版履约方案尚未启用' : '本版履约方案尚未允许展示', label: '办理方案启用', href});
  } else if (goodsAppDisplayView(slot.appDisplay).label === 'App 展示待核对') {
    gaps.push({message: '本版方案的启用状态待核对', label: '查看履约方案', href});
  } else {
    for (const reason of slot.appDisplay!.reasons) {
      if (!['VEHICLE_NOT_PUBLISHED', 'CATALOG_NOT_PUBLISHED', 'APPLICATION_UNAVAILABLE'].includes(reason.code)) {
        gaps.push({message: reason.message, label: '查看履约方案', href});
      }
    }
    if (!catalog.publishedPlanCount || checks.some(check => check.key === 'PRODUCT' && !check.passed)) {
      gaps.push({message: '本车已启用方案的来源待核对', label: '核对方案来源', href});
    }
  }
  for (const blocker of catalog.blockers) {
    if (!['VEHICLE_NOT_ACTIVATED', 'CATALOG_PLAN_REQUIRED'].includes(blocker.code)) gaps.push({message: blocker.message, label: '查看车辆状态', href: publicationCheckHref(car.id, 'overview')});
  }
  const registration = car.cooperationRegistration;
  const partner = car.cooperationOwner || (registration?.owners.length === 1 ? registration.owners[0] : undefined);
  const partnerHref = partner ? resourceHref('partners', partner.id, 'agreements') : '#partners';
  const partnerMessage = registration?.status === 'CONFLICT' ? '合作方关联待核对'
    : car.cooperationOwner ? `当前合作方为 ${car.cooperationOwner.name}，租期覆盖在商品复核时确认`
    : partner ? `${partner.name}的有效合作协议待核对` : '尚未读取到本车有效合作关系';
  return <div className="luxury-stock-detail" aria-label={carLabel(car) + '履约条件'}>
    <p role="status"><strong>{gaps.length ? '有待处理事项' : '方案与共享车源已核对'}</strong></p>
    {gaps.length ? <ul>{gaps.map((gap, index) => <li key={index}><span>{gap.message}</span> <GuidanceLink href={gap.href}>{gap.label}</GuidanceLink></li>)}</ul> : null}
    <p>{partnerMessage} <GuidanceLink href={partnerHref}>打开合作协议</GuidanceLink></p>
    <GuidanceLink href={href}>办理本车履约方案</GuidanceLink>
  </div>;
}
