use std::time::Duration;

pub(crate) fn retry_transient<T, E>(
    mut operation: impl FnMut() -> Result<T, E>,
    retryable: impl Fn(&E) -> bool,
    mut wait: impl FnMut(Duration),
) -> Result<T, E> {
    for attempt in 0..5 {
        match operation() {
            Ok(value) => return Ok(value),
            Err(error) if attempt < 4 && retryable(&error) => {
                wait(Duration::from_millis(30 * (1 << attempt)));
            }
            Err(error) => return Err(error),
        }
    }
    unreachable!()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn recovers_when_another_app_temporarily_owns_the_clipboard() {
        let mut attempts = 0;
        let mut delays = Vec::new();
        let result = retry_transient(|| {
            attempts += 1;
            if attempts < 4 { Err("busy") } else { Ok("written") }
        }, |error| *error == "busy", |delay| delays.push(delay.as_millis()));
        assert_eq!(result, Ok("written"));
        assert_eq!(delays, [30, 60, 120]);
    }

    #[test]
    fn does_not_retry_permanent_errors_or_loop_forever() {
        let mut attempts = 0;
        let result: Result<(), _> = retry_transient(|| { attempts += 1; Err("busy") }, |_| true, |_| {});
        assert_eq!(result, Err("busy"));
        assert_eq!(attempts, 5);
        let result: Result<(), _> = retry_transient(|| Err("unsupported"), |_| false, |_| panic!("must not retry"));
        assert_eq!(result, Err("unsupported"));
    }
}
