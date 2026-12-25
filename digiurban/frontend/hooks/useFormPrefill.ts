/**
 * ============================================================================
 * HOOK DE PRÉ-PREENCHIMENTO DE FORMULÁRIOS
 * ============================================================================
 *
 * Hook React customizado que automatiza o pré-preenchimento de formulários
 * de serviços com dados do cidadão autenticado.
 *
 * Features:
 * - Pré-preenchimento automático baseado nos dados do cidadão
 * - Detecção de campos preenchidos para feedback visual
 * - Validação de dados desatualizados
 * - Type-safe com TypeScript
 * - Integrado com CitizenAuthContext
 */

import { useState, useEffect, useMemo } from 'react';
import { useCitizenAuth } from '@/contexts/CitizenAuthContext';
import {
  prefillFormData,
  getPrefilledFields,
  getPrefilledMessage,
  validatePrefilledData
} from '@/lib/form-prefill-mapper';

interface FormField {
  id: string;
  type: string;
  label: string;
  placeholder?: string;
  required: boolean;
  options?: string[];
}

interface UseFormPrefillOptions {
  fields: FormField[];
  onPrefillComplete?: (prefilledCount: number) => void;
  validateOnMount?: boolean;
  /** denúncia anônima: preenche só os campos citizen_*, nunca as perguntas do serviço */
  onlyCitizenFields?: boolean;
  citizenData?: any; // Permitir passar dados do cidadão externamente (para admin)
}

interface UseFormPrefillReturn {
  formData: Record<string, any>;
  setFormData: React.Dispatch<React.SetStateAction<Record<string, any>>>;
  updateField: (fieldId: string, value: any) => void;
  prefilledFields: string[];
  prefilledCount: number;
  totalFields: number;
  prefilledMessage: string;
  isFieldPrefilled: (fieldId: string) => boolean;
  hasPrefilledData: boolean;
  isValid: boolean;
  outdatedFields: string[];
  refreshPrefill: () => void;
  /** o cadastro já foi aplicado aos campos */
  isReady: boolean;
  /** campos preenchidos pelo cadastro na abertura (não muda quando a pessoa digita) */
  profileFields: string[];
}

/**
 * Hook customizado para pré-preenchimento de formulários
 *
 * @example
 * ```tsx
 * const {
 *   formData,
 *   updateField,
 *   prefilledMessage,
 *   isFieldPrefilled
 * } = useFormPrefill({
 *   fields: service.formSchema.fields
 * });
 * ```
 */
export function useFormPrefill(options: UseFormPrefillOptions): UseFormPrefillReturn {
  const { fields, onPrefillComplete, validateOnMount = true, citizenData, onlyCitizenFields = false } = options;

  // Usar citizenData se fornecido (para admin), caso contrário usar contexto (para cidadão)
  let contextCitizen = null;
  try {
    const auth = useCitizenAuth();
    contextCitizen = auth.citizen;
  } catch (error) {
    // Ignorar erro se não estiver em contexto de cidadão
  }

  const citizen = citizenData || contextCitizen;

  const [formData, setFormData] = useState<Record<string, any>>({});
  const [isInitialized, setIsInitialized] = useState(false);
  const [profileFields, setProfileFields] = useState<string[]>([]);

  // Inicializar formulário com dados pré-preenchidos
  useEffect(() => {
    if (!fields || fields.length === 0) {
      return;
    }

    // Aguardar cidadão estar carregado antes de pré-preencher
    if (!citizen || !citizen.id) {
      // Inicializar vazio enquanto aguarda
      const emptyData: Record<string, any> = {};
      fields.forEach(field => {
        emptyData[field.id] = field.type === 'select' ? '' : (field.type === 'number' ? 0 : '');
      });
      setFormData(emptyData);
      return;
    }

    const initialData = prefillFormData(fields, citizen);
    if (onlyCitizenFields) {
      const empty = prefillFormData(fields, null);
      fields.forEach(({ id }) => {
        if (!id.toLowerCase().startsWith('citizen_')) initialData[id] = empty[id];
      });
    }

    const prefilled = getPrefilledFields(fields, initialData);
    setFormData(initialData);
    setProfileFields(prefilled);
    setIsInitialized(true);

    // Notificar callback sobre campos preenchidos
    if (onPrefillComplete) {
      onPrefillComplete(prefilled.length);
    }
  }, [fields, citizen?.id, onlyCitizenFields]); // Reexecutar se os campos ou o cidadão mudarem

  // Calcular campos pré-preenchidos (memoizado para performance)
  const prefilledFields = useMemo(() => {
    if (!isInitialized) return [];
    return getPrefilledFields(fields, formData);
  }, [formData, fields, isInitialized]);

  // Estatísticas de preenchimento
  const prefilledCount = prefilledFields.length;
  const totalFields = fields.length;
  const hasPrefilledData = prefilledCount > 0;

  // Mensagem de feedback
  const prefilledMessage = useMemo(() => {
    return getPrefilledMessage(prefilledCount, totalFields);
  }, [prefilledCount, totalFields]);

  // Validar dados pré-preenchidos
  const validation = useMemo(() => {
    if (!citizen || !isInitialized) {
      return { isValid: true, outdatedFields: [] };
    }

    if (validateOnMount) {
      return validatePrefilledData(formData, citizen);
    }

    return { isValid: true, outdatedFields: [] };
  }, [formData, citizen, validateOnMount, isInitialized]);

  // Função para atualizar campo individual
  const updateField = (fieldId: string, value: any) => {
    setFormData(prev => ({
      ...prev,
      [fieldId]: value
    }));
  };

  // Verificar se campo foi pré-preenchido
  const isFieldPrefilled = (fieldId: string): boolean => {
    return prefilledFields.includes(fieldId);
  };

  // Função para recarregar pré-preenchimento (útil se dados do cidadão mudarem)
  const refreshPrefill = () => {
    const refreshedData = prefillFormData(fields, citizen);
    setFormData(refreshedData);
  };

  return {
    formData,
    setFormData,
    updateField,
    prefilledFields,
    prefilledCount,
    totalFields,
    prefilledMessage,
    isFieldPrefilled,
    hasPrefilledData,
    isValid: validation.isValid,
    outdatedFields: validation.outdatedFields,
    refreshPrefill,
    isReady: isInitialized,
    profileFields
  };
}

/**
 * Hook simplificado para casos básicos
 * Retorna apenas formData e updateField
 */
export function useSimpleFormPrefill(fields: FormField[]) {
  const { formData, updateField } = useFormPrefill({ fields });
  return { formData, updateField };
}

/**
 * Hook para verificar se há dados desatualizados
 * Útil para mostrar avisos ao usuário
 */
export function useFormPrefillValidation(
  formData: Record<string, any>,
  citizen: any
): { hasOutdatedData: boolean; outdatedFields: string[] } {
  const validation = useMemo(() => {
    if (!citizen) {
      return { hasOutdatedData: false, outdatedFields: [] };
    }

    const result = validatePrefilledData(formData, citizen);

    return {
      hasOutdatedData: !result.isValid,
      outdatedFields: result.outdatedFields
    };
  }, [formData, citizen]);

  return validation;
}
