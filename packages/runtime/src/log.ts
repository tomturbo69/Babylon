export type LogLevel = 'info' | 'warn' | 'error'
export interface LogSource { path?: string; entityId?: string }
export type LogFn = (level: LogLevel, message: string, source?: LogSource) => void
