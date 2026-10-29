import { updateErrorMessage } from './update-errors.js';

export async function performUpdate({ check, previous, onUpdate, onStage, onProgress, relaunch }) {
  let stage = 'check';
  try {
    onStage(stage);
    // A failed native resource must never prevent a fresh attempt.
    try { await previous?.close(); } catch {}
    const update = await check({ timeout: 15_000 });
    onUpdate(update);
    if (!update) return false;
    stage = 'download'; onStage(stage);
    await update.download(onProgress, { timeout: 120_000 });
    stage = 'install'; onStage(stage);
    await update.install();
    stage = 'restart'; onStage(stage);
    await relaunch();
    return true;
  } catch (cause) {
    const error = new Error(updateErrorMessage(cause));
    error.stage = stage;
    throw error;
  }
}
