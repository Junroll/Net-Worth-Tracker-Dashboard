//! Base ten throughout. The v1 codec permits 64 places on either side of
//! the point. Use little-endian digits to align every quantity exactly.
use super::*;

const SCALE: usize = 64;
const WIDTH: usize = SCALE * 2;

fn digits(n: &Decimal) -> Result<[i32; WIDTH]> {
    let s = Decimal::stored(n.as_str())?;
    let (whole, fraction) = s.0.split_once('.').unwrap_or((&s.0, ""));
    let mut out = [0; WIDTH];
    for (slot, byte) in out[SCALE - fraction.len()..]
        .iter_mut()
        .zip(fraction.bytes().rev().chain(whole.bytes().rev()))
    {
        *slot = i32::from(byte - b'0');
    }
    Ok(out)
}

// A product column has at most WIDTH contributions of at most 9*9,
// plus carry. A quantity column has at most two digits plus carry/borrow.
fn normalize(columns: &mut [i32]) -> i32 {
    let mut carry = 0;
    for digit in columns {
        let n = *digit + carry;
        *digit = n.rem_euclid(10);
        carry = n.div_euclid(10);
    }
    carry
}

/// Positive product rounded once, half up, to whole hundredths.
pub fn settlement(units: &Decimal, price: &Decimal) -> Result<Minor> {
    create::check_inputs(units, price)?;
    let mut product = [0; WIDTH * 2];
    let rhs = digits(price)?;
    for (i, a) in digits(units)?
        .into_iter()
        .enumerate()
        .filter(|(_, a)| *a != 0)
    {
        for (j, b) in rhs.iter().enumerate() {
            product[i + j] += a * b;
        }
    }
    ensure!(normalize(&mut product) == 0, "product overflow");
    let cent = 2 * SCALE - 2;
    let amount = product[cent..]
        .iter()
        .rev()
        .try_fold(0i64, |n, &d| n.checked_mul(10)?.checked_add(i64::from(d)))
        .and_then(|n| n.checked_add(i64::from(product[cent - 1] >= 5)))
        .context("settlement overflow")?;
    ensure!(
        (1..=cash::LIMIT).contains(&amount),
        "settlement out of range"
    );
    Ok(Minor(amount))
}

impl Balance {
    /// Posted security units, including materialized openings. Check every
    /// prefix in date/sequence order, even after the requested day.
    pub fn posted_units(&self, through: &str) -> Result<Decimal> {
        day(through)?;
        ensure!(
            self.instrument.is_some() && !self.postings.is_empty(),
            "expected posted security"
        );
        let mut rows = self.postings.iter().collect::<Vec<_>>();
        rows.sort_by_key(|p| (&p.day, p.sequence));
        let mut total = [0; WIDTH];
        let mut answer = [0; WIDTH];
        for p in rows {
            let sign = match p.side.as_str() {
                "BUY" => 1,
                "SELL" => -1,
                _ => anyhow::bail!("invalid trade side"),
            };
            for (slot, d) in total
                .iter_mut()
                .zip(digits(p.units.as_ref().context("units")?)?)
            {
                *slot += sign * d;
            }
            let carry = normalize(&mut total);
            ensure!(carry >= 0, "insufficient units on {}", p.day);
            ensure!(carry == 0, "quantity overflow");
            if p.day.as_str() <= through {
                answer = total;
            }
        }
        let mut s: String = answer
            .iter()
            .rev()
            .map(|d| char::from(b'0' + *d as u8))
            .collect();
        s.insert(SCALE, '.');
        Decimal::parse(&s)
    }
}
