export const blindBoxDocumentTypes={
 subscription:'ELECTRONIC_LUXURY_BLIND_BOX_SUBSCRIPTION_V1',
 allocation:'ELECTRONIC_LUXURY_BLIND_BOX_ALLOCATION_V1',
 crossLessor:'ELECTRONIC_LUXURY_BLIND_BOX_CROSS_LESSOR_V1',
 designated:'ELECTRONIC_LUXURY_BLIND_BOX_DESIGNATED_V1',
 return:'ELECTRONIC_LUXURY_BLIND_BOX_RETURN_V1',
 drawRules:'LUXURY_BLIND_BOX_DRAW_RULES_R4',
 settlement:'ELECTRONIC_LUXURY_BLIND_BOX_SETTLEMENT_R4',
 handoverRules:'LUXURY_BLIND_BOX_HANDOVER_RULES_R4',
} as const;

export const drawFlexDocumentTypes={
 subscription:'ELECTRONIC_LUXURY_BLIND_BOX_SUBSCRIPTION_R5',
 allocation:'ELECTRONIC_LUXURY_BLIND_BOX_ALLOCATION_R5',
 crossLessor:'ELECTRONIC_LUXURY_BLIND_BOX_CROSS_LESSOR_R5',
 designated:'ELECTRONIC_LUXURY_BLIND_BOX_DESIGNATED_R5',
 return:'ELECTRONIC_LUXURY_BLIND_BOX_RETURN_R5',
 drawRules:'LUXURY_BLIND_BOX_DRAW_RULES_R5',
 settlement:'ELECTRONIC_LUXURY_BLIND_BOX_SETTLEMENT_R5',
 handoverRules:'LUXURY_BLIND_BOX_HANDOVER_RULES_R5',
} as const satisfies Record<keyof typeof blindBoxDocumentTypes,string>;
export const blindBoxTemplateTypes=[...Object.values(blindBoxDocumentTypes),...Object.values(drawFlexDocumentTypes)];
