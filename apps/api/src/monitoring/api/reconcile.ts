import type { Command, Threshold } from '@starter/contracts';
import { DEFAULT_THRESHOLDS, type MonitorRow } from '../../database/schema.js';

const sameKey = (a: Threshold, b: Threshold) => a.parameter === b.parameter && a.operator === b.operator;

/**
 * Commands that bring a monitor that just restarted (back to the simulator defaults:
 * sending, both parameters, default thresholds) to the configuration chosen in the console.
 */
export function reconcileCommands(monitor: MonitorRow): Command[] {
  const commands: Command[] = [];

  for (const threshold of DEFAULT_THRESHOLDS) {
    if (!monitor.thresholds.some((t) => sameKey(t, threshold))) {
      commands.push({ command: 'remove-threshold', parameter: threshold.parameter, operator: threshold.operator });
    }
  }
  for (const threshold of monitor.thresholds) {
    const fallback = DEFAULT_THRESHOLDS.find((t) => sameKey(t, threshold));
    if (fallback?.value !== threshold.value) commands.push({ command: 'set-threshold', ...threshold });
  }
  if (!monitor.spo2Enabled || !monitor.temperatureEnabled) {
    commands.push({ command: 'set-parameters', spo2: monitor.spo2Enabled, temperature: monitor.temperatureEnabled });
  }
  if (!monitor.sending) commands.push({ command: 'stop' });

  return commands;
}
