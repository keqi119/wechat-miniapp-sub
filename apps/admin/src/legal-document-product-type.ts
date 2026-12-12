export const legalDocumentProductTypeOptions = [
 ['EV_SUBSCRIPTION','纯电订阅'],
 ['LUXURY_SUBSCRIPTION','豪车订阅'],
 ['COMMON','共用文书'],
 ['UNCLASSIFIED','待归类'],
] as const;

export type LegalDocumentProductType = typeof legalDocumentProductTypeOptions[number][0];

export function isLegalDocumentProductType(value: unknown): value is LegalDocumentProductType {
 return legalDocumentProductTypeOptions.some(([type])=>type===value);
}

/** Classification is supplied by the API's fixed document-type mapping, never inferred from titles. */
export function legalDocumentProductTypeLabel(value: unknown): string {
 return legalDocumentProductTypeOptions.find(([type])=>type===value)?.[1] ?? '待归类';
}
