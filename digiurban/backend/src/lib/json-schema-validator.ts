import Ajv from 'ajv';
import addFormats from 'ajv-formats';
import { prisma } from './prisma';

/**
 * Validador de JSON Schema para formulários de serviços
 *
 * Usa AJV (Another JSON Schema Validator) para validar dados
 * de formulários contra schemas JSON Schema definidos nos serviços.
 */

// Criar instância do AJV com configurações
const ajv = new Ajv({
  allErrors: true, // Retornar todos os erros, não apenas o primeiro
  removeAdditional: false, // Não remover propriedades adicionais
  useDefaults: true, // Aplicar valores padrão definidos no schema
  coerceTypes: true, // Converter tipos automaticamente (ex: "123" -> 123)
  strict: false, // Modo não-estrito para maior flexibilidade
});

// Adicionar formatos comuns (email, url, date, etc.)
addFormats(ajv);

// O campo de hora do navegador manda "14:30" e o de data e hora "2026-03-25T14:30".
// O formato padrão exige segundos e fuso, e recusava o pedido do cidadão.
const HORA = '([01]\\d|2[0-3]):[0-5]\\d(:[0-5]\\d(\\.\\d+)?)?(Z|[+-]([01]\\d|2[0-3]):[0-5]\\d)?';
const horaValida = new RegExp(`^${HORA}$`, 'i');
const dataValida = ajv.compile({ type: 'string', format: 'date' });
ajv.addFormat('time', horaValida);
ajv.addFormat('date-time', (value: string) => {
  const [dia, hora, resto] = value.split(/T/i);
  return resto === undefined && !!hora && dataValida(dia) && horaValida.test(hora);
});

/**
 * Valida dados de formulário contra um JSON Schema
 *
 * @param schema - JSON Schema do formulário
 * @param data - Dados a serem validados
 * @returns { valid: boolean, errors: string[] }
 */
export function validateFormData(
  schema: any,
  data: any
): { valid: boolean; errors: string[] } {
  try {
    // Se não houver schema, considerar válido
    if (!schema || typeof schema !== 'object') {
      return { valid: true, errors: [] };
    }

    // Compilar o schema
    const validate = ajv.compile(schema);

    // Validar os dados
    const valid = validate(data);

    if (valid) {
      return { valid: true, errors: [] };
    }

    // Formatar erros de forma legível
    const errors = (validate.errors || []).map(error => {
      const field = error.instancePath ? error.instancePath.replace('/', '') : 'root';

      switch (error.keyword) {
        case 'required':
          return `O campo '${error.params.missingProperty}' é obrigatório`;
        case 'type':
          return `O campo '${field}' deve ser do tipo ${error.params.type}`;
        case 'format':
          return `O campo '${field}' está em formato inválido (esperado: ${error.params.format})`;
        case 'minLength':
          return `O campo '${field}' deve ter no mínimo ${error.params.limit} caracteres`;
        case 'maxLength':
          return `O campo '${field}' deve ter no máximo ${error.params.limit} caracteres`;
        case 'minimum':
          return `O campo '${field}' deve ser maior ou igual a ${error.params.limit}`;
        case 'maximum':
          return `O campo '${field}' deve ser menor ou igual a ${error.params.limit}`;
        case 'pattern':
          return `O campo '${field}' não corresponde ao padrão esperado`;
        case 'enum':
          return `O campo '${field}' deve ser um dos valores: ${error.params.allowedValues.join(', ')}`;
        default:
          return `Erro no campo '${field}': ${error.message}`;
      }
    });

    return { valid: false, errors };
  } catch (error) {
    console.error('Erro ao validar schema:', error);
    return {
      valid: false,
      errors: ['Erro interno ao validar formulário']
    };
  }
}

/**
 * Valida dados de serviço contra seu formSchema
 *
 * @param service - Serviço contendo formSchema
 * @param data - Dados a serem validados
 * @returns { valid: boolean, errors: string[] }
 */
export function validateServiceFormData(
  service: any,
  data: any
): { valid: boolean; errors: string[] } {
  // Se o serviço não tiver formSchema, considerar válido
  if (!service?.formSchema) {
    return { valid: true, errors: [] };
  }

  const formSchema = service.formSchema;

  // Se formSchema já é um JSON Schema válido (tem type, properties, etc.)
  if (formSchema.type === 'object' && formSchema.properties) {
    // ✅ FIX: Remover campos do cidadão da validação (são preenchidos pelo backend)
    const cleanedSchema = { ...formSchema };

    // ✅ COMPLETO: Campos do cidadão que devem ser ignorados na validação do customFormData
    // Suporta AMBOS os formatos: legacy (sem prefixo) e novo (com prefixo citizen_*)
    const citizenFieldsToIgnore = [
      // Formato legacy (sem prefixo)
      'nome', 'cpf', 'rg', 'datanascimento', 'email', 'telefone',
      'telefonesecundario', 'cep', 'logradouro', 'numero', 'complemento',
      'bairro', 'cidade', 'uf', 'nomemae', 'estadocivil', 'profissao', 'rendafamiliar',

      // ✅ NOVO: Formato com prefixo citizen_* (normalizado)
      'citizen_name', 'citizen_cpf', 'citizen_rg', 'citizen_birthdate',
      'citizen_email', 'citizen_phone', 'citizen_phonesecondary',
      'citizen_zipcode', 'citizen_address', 'citizen_addressnumber',
      'citizen_addresscomplement', 'citizen_neighborhood', 'citizen_city',
      'citizen_state', 'citizen_mothername', 'citizen_maritalstatus',
      'citizen_occupation', 'citizen_familyincome'
    ];

    if (Array.isArray(cleanedSchema.required)) {
      // Filtrar required removendo campos citizen
      cleanedSchema.required = cleanedSchema.required.filter(
        (field: string) => !citizenFieldsToIgnore.includes(field.toLowerCase())
      );

      console.log('[Validation] Campos obrigatórios após filtrar citizen:', cleanedSchema.required);
    }

    // ✅ ADICIONAL: Remover campos citizen de properties também
    if (cleanedSchema.properties) {
      const originalPropsCount = Object.keys(cleanedSchema.properties).length;

      Object.keys(cleanedSchema.properties).forEach(key => {
        const lowerKey = key.toLowerCase();
        // Remover se começar com citizen_ OU se estiver na lista de campos citizen legacy
        if (lowerKey.startsWith('citizen_') || citizenFieldsToIgnore.includes(lowerKey)) {
          delete cleanedSchema.properties[key];
          console.log(`[Validation] Removido campo citizen de properties: ${key}`);
        }
      });

      const finalPropsCount = Object.keys(cleanedSchema.properties).length;
      if (originalPropsCount !== finalPropsCount) {
        console.log(`[Validation] Properties filtradas: ${originalPropsCount} → ${finalPropsCount}`);
      }
    }

    return validateFormData(cleanedSchema, data);
  }

  // Se formSchema é o formato legado (array de fields)
  if (Array.isArray(formSchema.fields)) {
    // Converter para JSON Schema
    const schema = convertLegacyToJsonSchema(formSchema.fields);
    return validateFormData(schema, data);
  }

  // Formato desconhecido, considerar válido
  return { valid: true, errors: [] };
}

/**
 * Converte formato legado de campos para JSON Schema
 *
 * @param fields - Array de campos legados
 * @returns JSON Schema
 */
function convertLegacyToJsonSchema(fields: any[]): any {
  const properties: Record<string, any> = {};
  const required: string[] = [];

  fields.forEach(field => {
    const { id, type, label, required: isRequired, options, placeholder } = field;

    // ✅ FILTRO: Ignorar campos citizen_* na validação
    // Esses campos são preenchidos pelo backend via citizenId autenticado
    // e não devem ser exigidos no customFormData do frontend
    if (id.toLowerCase().startsWith('citizen_')) {
      console.log(`[Validation] Ignorando campo citizen_* na validação: ${id}`);
      return; // Pula este campo
    }

    // Mapear tipo legado para tipo JSON Schema
    let schemaType = 'string';
    let format: string | undefined;

    switch (type) {
      case 'text':
      case 'textarea':
        schemaType = 'string';
        break;
      case 'number':
        schemaType = 'number';
        break;
      case 'date':
        schemaType = 'string';
        format = 'date';
        break;
      case 'email':
        schemaType = 'string';
        format = 'email';
        break;
      case 'checkbox':
        schemaType = 'boolean';
        break;
      case 'select':
        schemaType = 'string';
        break;
      default:
        schemaType = 'string';
    }

    properties[id] = {
      type: schemaType,
      title: label,
      description: placeholder
    };

    if (format) {
      properties[id].format = format;
    }

    if (options && type === 'select') {
      properties[id].enum = options;
    }

    if (isRequired) {
      required.push(id);
    }
  });

  return {
    type: 'object',
    properties,
    required,
    additionalProperties: true
  };
}

/**
 * Middleware Express para validar formData de serviços
 *
 * Uso:
 * router.post('/services/:id/request', validateServiceFormMiddleware, async (req, res) => {
 *   // formData já foi validado
 * });
 */
export async function validateServiceFormMiddleware(req: any, res: any, next: any) {
  try {
    const { id: serviceId } = req.params;

    // Parse customFormData se for string
    let customFormData = req.body.customFormData;
    if (typeof customFormData === 'string') {
      try {
        customFormData = JSON.parse(customFormData);
      } catch (e) {
        return res.status(400).json({ error: 'customFormData inválido' });
      }
    }

    // Se não houver customFormData, pular validação
    if (!customFormData || Object.keys(customFormData).length === 0) {
      return next();
    }

    // Otimização VPS (docs/PLANO-OTIMIZACAO-VPS.md, C2): este middleware criava um
    // `new PrismaClient()` A CADA REQUISIÇÃO com customFormData, abrindo um pool novo
    // (~9-13 conexões) que nunca era desconectado, contra um max_connections=100.
    // Era também furo de isolamento multi-tenant: o cliente avulso não carrega a
    // tenantExtension, então esta query não era escopada por tenantId.
    const service = await prisma.serviceSimplified.findUnique({
      where: { id: serviceId }
    });

    if (!service) {
      return res.status(404).json({ error: 'Serviço não encontrado' });
    }

    // Validar formData
    const validation = validateServiceFormData(service, customFormData);

    if (!validation.valid) {
      return res.status(400).json({
        error: 'Dados do formulário inválidos',
        details: validation.errors
      });
    }

    // Validação OK, continuar
    next();
  } catch (error) {
    console.error('Erro no middleware de validação:', error);
    next(); // Continuar mesmo com erro (não bloquear request)
  }
}
