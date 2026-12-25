/**
 * Porta de entrada do protetor no Digiurban.
 * `core/` é independente e será publicado; `digiurban/` tem as regras da casa.
 */
import { createProtector } from './core/protect';
import type { Protected, ProtectInput } from './core/types';
import { AI_PURPOSES } from './digiurban/purposes';

const protector = createProtector({ purposes: AI_PURPOSES });

/** Lança ProtectionError: quem chama segue sem IA. */
export function protect(input: ProtectInput): Protected {
  return protector(input);
}

export * from './core/types';
export { createProtector } from './core/protect';
export type { PurposeDefinition, ProtectorOptions } from './core/protect';
export { AI_PURPOSES, isAiPurpose, isPurposeAllowedInArea } from './digiurban/purposes';
export type { AiPurpose, DigiurbanPurpose } from './digiurban/purposes';
export {
  AI_BLOCKED_DEPARTMENTS, deriveFieldPolicies, deriveFieldPolicy, isAiBlockedArea, isSensitiveTopic, protectServiceData,
} from './digiurban/field-policy';
export { hasPersonalSensitiveText } from './digiurban/sensitive-text';
export type { AreaInput, FieldPolicy, ServiceProtection } from './digiurban/field-policy';
