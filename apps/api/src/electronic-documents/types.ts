export const electronicDocumentKinds = [
  'SUBSCRIPTION','DELIVERY_DELAY','VEHICLE_SWAP','RENEWAL','PRE_DELIVERY_CANCELLATION',
  'EARLY_TERMINATION','RETURN_SETTLEMENT','RENEWAL_CANCELLATION',
  'COOPERATION','COOPERATION_GRANT','COOPERATION_AMENDMENT','COOPERATION_TERMINATION',
  'BLIND_BOX_ALLOCATION','BLIND_BOX_CROSS_ALLOCATION','BLIND_BOX_CROSS_LESSOR',
  'BLIND_BOX_DESIGNATED','BLIND_BOX_CROSS_DESIGNATED','BLIND_BOX_DESIGNATED_LESSOR','BLIND_BOX_DESIGNATED_RETURN','BLIND_BOX_CROSS_RETENTION'
] as const;
export type ElectronicDocumentKind = typeof electronicDocumentKinds[number];
export type SignerRole = 'CUSTOMER'|'OWNER'|'ACTUAL_OWNER'|'PLATFORM';
export type SigningMode = 'MANUAL'|'AUTO';
export type SignerStatus = 'PENDING'|'ISSUED'|'UNKNOWN'|'SIGNED'|'DECLINED'|'EXPIRED';
export type ElectronicTaskStatus = 'PREPARED'|'SIGNING'|'SIGNED'|'FILING'|'ARCHIVING'|'ARCHIVED'|'WITHDRAWN'|'DECLINED'|'EXPIRED'|'RETIRED';
export type OperationStatus = 'NOT_STARTED'|'REQUESTED'|'UNKNOWN'|'CONFIRMED';
export interface SigningContext {
  autoSigningPolicyVersion?: 3;
  authorityCreatedBefore?: string;
  signaturePolicy?: 'MANUAL_ONLY';
  blindBoxSubscription?: true;
  blindBoxRetention?: true;
  orderId?: string;
  kind: ElectronicDocumentKind;
  platformSubjectId: string;
  cooperationVersionId: string|null;
  vehicleIds: string[];
}
export interface AutoAuthorityEvidence {
  policyVersion?: 3;
  platformSubjectId?: string;
  applicationBinding?: string;
  id: string;
  subjectId: string;
  providerCustomerId: string;
  signatureId: string;
  delegateSubjectId: string;
  enabled: boolean;
  providerStatus: string;
  granteeVerified: boolean;
  businessEvidenceHash: string;
  channelEvidenceHash: string;
  validFrom: string;
  validUntil: string;
  checkedAt: string;
  documentKinds: ElectronicDocumentKind[];
  cooperationVersionIds: string[]|null;
  vehicleIds: string[]|null;
}
export interface SigningPartyInput {
  role: SignerRole;
  subjectId: string;
  subjectType: 'INDIVIDUAL'|'ENTERPRISE';
  providerCustomerId: string;
  identityVersion: number;
  identityHash: string;
  identityVerified: boolean;
  certificate: {subjectHash?:string;serialNo:string;status:string;validFrom:string;validUntil:string;checkedAt:string};
  signatureId?: string;
  autoAuthority?: AutoAuthorityEvidence|null;
}
export interface SigningModes {
  modes: Partial<Record<SignerRole,SigningMode>>;
  reasonCodes: string[];
}
export interface ElectronicPartyFacts extends SigningPartyInput {
  requiresEvidenceEnrichment?: boolean;
  documentAccepted?: boolean;
  transactionId: string;
  mode: SigningMode;
  status: SignerStatus;
}
export interface ElectronicTaskFacts {
  id: string;
  kind: ElectronicDocumentKind;
  context: SigningContext;
  status: ElectronicTaskStatus;
  uploadStatus: 'NOT_STARTED'|'REQUESTED'|'UNKNOWN'|'UPLOADED';
  filingStatus: OperationStatus;
  businessApproved: boolean;
  sourceSha256: string;
  parties: ElectronicPartyFacts[];
}
export type ElectronicAction =
  | {kind:'SIGN';role:SignerRole;mode:SigningMode}
  | {kind:'QUERY';role:SignerRole}
  | {kind:'UPLOAD'|'QUERY_UPLOAD'|'FILE'|'QUERY_FILING'|'ARCHIVE'|'DONE'}
  | {kind:'BLOCKED';code:string}
  | {kind:'NONE';reason:string};
export interface ElectronicPartyBinding {
  role: SignerRole;
  subjectId: string;
  subjectType: 'INDIVIDUAL'|'ENTERPRISE';
  providerCustomerId: string;
  identityVersion: number;
  identityHash: string;
  certSerialNo: string;
  certSubjectHash?: string;
  signatureId?: string;
  transactionId: string;
  mode: SigningMode;
  authorityEvidenceHash?: string;
}
export interface ElectronicSignerProof extends ElectronicPartyBinding {
  providerContractId: string;
  sourceSha256: string;
  status: 'SIGNED';
  attemptedAt: string;
  verifiedAt: string;
  providerSignedAt: string;
  providerSignedAtRaw: string;
  providerSignedAtPrecisionMs: number;
  queryEvidenceHash: string;
}
export interface ElectronicArchiveProof {
  taskId: string;
  archiveVersionId: string;
  kind: ElectronicDocumentKind;
  businessHash: string;
  providerContractId: string;
  status: 'ARCHIVED';
  sourceFile: {id:string;sha256:string};
  finalFile: {id:string;sha256:string;mimeType:string;size:number};
  finalVerification: {providerContractId:string;sourceSha256:string;finalSha256:string;subjects:string[];integrity:true;timestamps:true;evidenceHash:string;verifiedAt:string};
  uploadedAt: string;
  parties: ElectronicSignerProof[];
  filing: {status:'CONFIRMED';providerContractId:string;responseHash:string;confirmedAt:string};
  archivedAt: string;
}
export interface ElectronicBinding {
  taskId: string;
  archiveVersionId: string;
  kind: ElectronicDocumentKind;
  businessHash: string;
  providerContractId: string;
  sourceFileId: string;
  sourceSha256: string;
  finalFileId: string;
  finalSha256: string;
  now: Date;
  parties: ElectronicPartyBinding[];
}
