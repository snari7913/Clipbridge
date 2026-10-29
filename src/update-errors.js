// Tauri IPC rejects with a string, while browser APIs usually throw Error.
export function updateErrorMessage(error) {
  if (typeof error === 'string' && error.trim() && error !== 'undefined') return error;
  if (typeof error?.message === 'string' && error.message.trim()) return error.message;
  if (typeof error?.error === 'string' && error.error.trim()) return error.error;
  return '오류 내용을 확인하지 못했습니다. 다시 시도하거나 최신 설치 파일을 받아주세요.';
}
