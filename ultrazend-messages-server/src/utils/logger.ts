import fs from 'fs';
import path from 'path';
import winston from 'winston';

// O registro sai só pela saída do contêiner, que o Docker guarda e troca sozinho.
// Os arquivos de versões antigas não tinham prazo: são apagados ao subir.
try {
  for (const name of fs.readdirSync('logs')) {
    if (/^(error|combined)\d*\.log$/.test(name)) fs.unlinkSync(path.join('logs', name));
  }
} catch {
  // pasta não existe ou não pode ser alterada: o serviço sobe do mesmo jeito
}

const logLevel = process.env.LOG_LEVEL || 'info';

export const logger = winston.createLogger({
  level: logLevel,
  format: winston.format.combine(
    winston.format.timestamp({ format: 'YYYY-MM-DD HH:mm:ss' }),
    winston.format.errors({ stack: true }),
    winston.format.splat(),
    winston.format.json()
  ),
  defaultMeta: { service: 'ultrazend-messages' },
  transports: [
    new winston.transports.Console({
      format: winston.format.combine(
        winston.format.colorize(),
        winston.format.printf(({ timestamp, level, message, service, ...meta }) => {
          let metaStr = '';
          if (Object.keys(meta).length > 0) {
            metaStr = '\n' + JSON.stringify(meta, null, 2);
          }
          return `${timestamp} [${service}] ${level}: ${message}${metaStr}`;
        })
      ),
    }),
  ],
});

export default logger;
