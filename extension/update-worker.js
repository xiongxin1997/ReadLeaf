import { updateBase } from './base-update.js';

// Chrome pages may outlive the MV3 background worker. Keep the download and
// CPU-intensive conversion in a dedicated worker owned by the management tab.
try {
  await navigator.locks.request('readleaf-base-update', { ifAvailable: true }, async lock => {
    if (!lock) throw new Error('另一标签页正在更新基础词库。');
    const result = await updateBase(text => postMessage({ progress: text }));
    postMessage({ result });
  });
} catch (error) {
  postMessage({ error: error.name === 'QuotaExceededError' ? '存储空间不足，请腾出空间后再试。' : error.message });
}
