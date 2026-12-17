import type { Command, Operator, Parameter, ScenarioName } from '@starter/contracts';
import { SCENARIOS } from '@starter/contracts';

/**
 * Validates a command received from the console before it is published to a monitor.
 * Returns null when the body is not one of the commands the simulator accepts.
 */
export function parseCommand(body: unknown): Command | null {
  if (typeof body !== 'object' || body === null || Array.isArray(body)) return null;
  const b = body as Record<string, unknown>;
  const isParameter = (v: unknown): v is Parameter => v === 'spo2' || v === 'temperature';
  const isOperator = (v: unknown): v is Operator => v === 'lt' || v === 'gt';

  switch (b['command']) {
    case 'start':
    case 'stop':
      return { command: b['command'] };
    case 'set-parameters': {
      const spo2 = b['spo2'];
      const temperature = b['temperature'];
      if (spo2 !== undefined && typeof spo2 !== 'boolean') return null;
      if (temperature !== undefined && typeof temperature !== 'boolean') return null;
      if (spo2 === undefined && temperature === undefined) return null;
      // Sending neither parameter would look like a stopped monitor: use "stop" for that.
      if (spo2 === false && temperature === false) return null;
      return {
        command: 'set-parameters',
        ...(spo2 !== undefined && { spo2 }),
        ...(temperature !== undefined && { temperature }),
      };
    }
    case 'set-threshold': {
      const value = b['value'];
      if (!isParameter(b['parameter']) || !isOperator(b['operator'])) return null;
      if (typeof value !== 'number' || !Number.isFinite(value)) return null;
      const [min, max] = b['parameter'] === 'spo2' ? [50, 100] : [25, 45];
      if (value < min || value > max) return null;
      return { command: 'set-threshold', parameter: b['parameter'], operator: b['operator'], value };
    }
    case 'remove-threshold':
      if (!isParameter(b['parameter']) || !isOperator(b['operator'])) return null;
      return { command: 'remove-threshold', parameter: b['parameter'], operator: b['operator'] };
    case 'set-scenario':
      if (!SCENARIOS.includes(b['scenario'] as ScenarioName)) return null;
      return { command: 'set-scenario', scenario: b['scenario'] as ScenarioName };
    default:
      return null;
  }
}
