use rusqlite::{Error as SqlError, ErrorCode};
use std::{error::Error, fmt, io};

#[derive(Clone, Copy, Debug, Eq, PartialEq)]
pub enum ErrorKind {
    Missing,
    Busy,
    Unversioned,
    UnsupportedSchema,
    UnsupportedSnapshot,
    Malformed,
    Storage,
    InvalidHistory,
}

/// Display is safe to present. The diagnostic source is for trusted callers only.
#[derive(Debug)]
pub struct ReadError {
    pub kind: ErrorKind,
    cause: Option<Box<dyn Error + Send + Sync>>,
}

impl fmt::Display for ReadError {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        self.kind.fmt(f)
    }
}

impl fmt::Display for ErrorKind {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        use ErrorKind::*;
        f.write_str(match self {
            Missing => "Ledger file not found. Check the snapshot path.",
            Busy => "Ledger is busy or locked. Close other connections before retrying.",
            Unversioned => "Unversioned ledger requires Python migration.",
            UnsupportedSchema => {
                "Unsupported ledger schema. Preserve the source and check compatibility."
            }
            UnsupportedSnapshot => "A closed, standalone rollback-mode snapshot is required.",
            Malformed => "Invalid ledger structure or data. Preserve the file for review.",
            Storage => "Could not read ledger storage. Check access to the snapshot.",
            InvalidHistory => "Cannot verify the embedded migration history. Check the build.",
        })
    }
}

impl Error for ReadError {
    fn source(&self) -> Option<&(dyn Error + 'static)> {
        self.cause.as_deref().map(|e| e as _)
    }
}

impl From<ErrorKind> for ReadError {
    fn from(kind: ErrorKind) -> Self {
        Self { kind, cause: None }
    }
}

impl From<io::Error> for ReadError {
    fn from(err: io::Error) -> Self {
        let kind = match err.kind() {
            io::ErrorKind::NotFound => ErrorKind::Missing,
            io::ErrorKind::UnexpectedEof => ErrorKind::Malformed,
            _ => ErrorKind::Storage,
        };
        Self {
            kind,
            cause: Some(Box::new(err)),
        }
    }
}

impl From<SqlError> for ReadError {
    fn from(err: SqlError) -> Self {
        use ErrorCode::*;
        let kind = match err.sqlite_error_code() {
            Some(DatabaseBusy | DatabaseLocked) => ErrorKind::Busy,
            // Fixed queries: SQLITE_ERROR includes absent tables and columns.
            Some(DatabaseCorrupt | NotADatabase | Unknown | SchemaChanged) => ErrorKind::Malformed,
            None if matches!(
                err,
                SqlError::InvalidColumnType(..)
                    | SqlError::SqlInputError { .. }
                    | SqlError::Utf8Error(..)
                    | SqlError::FromSqlConversionFailure(..)
                    | SqlError::IntegralValueOutOfRange(..)
                    | SqlError::QueryReturnedNoRows
            ) =>
            {
                ErrorKind::Malformed
            }
            _ => ErrorKind::Storage,
        };
        Self {
            kind,
            cause: Some(Box::new(err)),
        }
    }
}

pub(crate) type Result<T> = std::result::Result<T, ReadError>;

pub(crate) fn require(valid: bool) -> Result<()> {
    if valid {
        Ok(())
    } else {
        Err(ErrorKind::Malformed.into())
    }
}
