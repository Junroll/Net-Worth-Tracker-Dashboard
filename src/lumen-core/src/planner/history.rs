use super::Operation;
use crate::error::{require, ErrorKind, Result};
use std::ffi::CString;

pub(super) type Assets = &'static [&'static [(&'static str, &'static str)]];
pub(super) const SHIPPED: Assets = include!(concat!(env!("OUT_DIR"), "/history.rs"));

pub(super) struct Statement {
    pub sql: &'static str,
    pub operation: Operation,
}

pub(super) struct Step {
    pub schema: Vec<Statement>,
    pub additions: Vec<Statement>,
}

// The pinned files use LF. Test completeness at the same line boundaries
// as sqlite3.complete_statement, keeping the entire trigger body together.
fn split(asset: &'static str, sql: &'static str) -> Result<Vec<Statement>> {
    let mut statements = Vec::new();
    let (mut start, mut end) = (0, 0);
    for line in sql.split_inclusive('\n') {
        end += line.len();
        let pending = &sql[start..end];
        let cstr = CString::new(pending).map_err(|_| ErrorKind::InvalidHistory)?;
        // SAFETY: sqlite3_complete only reads this live NUL-terminated string.
        match unsafe { rusqlite::ffi::sqlite3_complete(cstr.as_ptr()) } {
            0 => continue,
            1 => (),
            _ => return Err(ErrorKind::InvalidHistory.into()),
        }
        statements.push(Statement {
            sql: pending.trim(),
            operation: Operation::Statement {
                asset,
                ordinal: statements.len() + 1,
            },
        });
        start = end;
    }
    require(sql[start..].trim().is_empty() && !statements.is_empty())?;
    Ok(statements)
}

pub(super) fn parse(assets: Assets) -> Result<Vec<Step>> {
    require(!assets.is_empty())?;
    assets
        .iter()
        .enumerate()
        .map(|(index, files)| {
            // Future SQL groups require explicit planning semantics.
            require(files.len() == if index == 0 { 2 } else { 1 })?;
            Ok(Step {
                schema: split(files[0].0, files[0].1)?,
                additions: if index == 0 {
                    split(files[1].0, files[1].1)?
                } else {
                    vec![]
                },
            })
        })
        .collect()
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn boundaries() {
        let sql="-- ;\nCREATE TRIGGER t AFTER INSERT ON a BEGIN\n SELECT ';';\n SELECT 2;\nEND;\n/* ; */ SELECT 'a;b';\n";
        let parts = split("a", sql).unwrap();
        assert_eq!(parts.len(), 2);
        assert!(parts[0].sql.ends_with("END;"));
        assert_eq!(parts[1].sql, "/* ; */ SELECT 'a;b';");
        assert_eq!(split("a", "SELECT 1; SELECT 2;\n").unwrap().len(), 1);
        for text in [
            "",
            "-- only",
            "SELECT 1;\n-- trailing",
            "SELECT 1;\nSELECT 2",
            "SELECT '\0';",
            "CREATE TRIGGER t AFTER INSERT ON a BEGIN SELECT 1;",
        ] {
            assert!(split("a", text).is_err());
        }
    }
}
