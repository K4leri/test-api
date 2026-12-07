export type Logger = (event: string, fields: Record<string, unknown>) => void;
export const logger: Logger = (event, fields) => {
  console.error(JSON.stringify({ time: new Date().toISOString(), event, ...fields }));
};
