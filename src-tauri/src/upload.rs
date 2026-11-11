use std::{future::Future,sync::atomic::{AtomicU8,Ordering}};
pub(crate) const IDLE:u8=0;
pub(crate) const UPLOADING:u8=1;
pub(crate) const FINALIZING:u8=2;
pub(crate) const CANCELLED:u8=3;
pub(crate) fn cancel(phase:&AtomicU8)->bool { phase.compare_exchange(UPLOADING,CANCELLED,Ordering::SeqCst,Ordering::SeqCst).is_ok() }
pub(crate) fn finalize(phase:&AtomicU8)->bool { phase.compare_exchange(UPLOADING,FINALIZING,Ordering::SeqCst,Ordering::SeqCst).is_ok() }
pub(crate) async fn cancellable<T>(request:impl Future<Output=Result<T,String>>,receiver:&mut tokio::sync::watch::Receiver<bool>)->Result<T,String> {
    if *receiver.borrow() {return Err("파일 전송을 취소했어요.".into());}
    tokio::select! { result=request=>result, _=receiver.changed()=>Err("파일 전송을 취소했어요.".into()) }
}
#[cfg(test)] mod tests {
    use super::*;
    #[test] fn cancellation_and_finalization_are_exclusive(){let p=AtomicU8::new(UPLOADING);assert!(cancel(&p));assert!(!finalize(&p));p.store(UPLOADING,Ordering::SeqCst);assert!(finalize(&p));assert!(!cancel(&p));}
    #[test] fn pending_requests_are_cancelled(){tauri::async_runtime::block_on(async{let(tx,mut rx)=tokio::sync::watch::channel(false);tauri::async_runtime::spawn(async move{tx.send_replace(true);});let result=cancellable(std::future::pending::<Result<(),String>>(),&mut rx).await;assert!(result.unwrap_err().contains("취소"));});}
}
