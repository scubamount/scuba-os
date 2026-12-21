//! Key names and US-layout characters to Linux evdev codes. Same table as web/src/keys.ts.
const FIRST: &str = "Escape Digit1 Digit2 Digit3 Digit4 Digit5 Digit6 Digit7 Digit8 Digit9 Digit0 Minus Equal Backspace Tab KeyQ KeyW KeyE KeyR KeyT KeyY KeyU KeyI KeyO KeyP BracketLeft BracketRight Enter ControlLeft KeyA KeyS KeyD KeyF KeyG KeyH KeyJ KeyK KeyL Semicolon Quote Backquote ShiftLeft Backslash KeyZ KeyX KeyC KeyV KeyB KeyN KeyM Comma Period Slash ShiftRight NumpadMultiply AltLeft Space CapsLock F1 F2 F3 F4 F5 F6 F7 F8 F9 F10";
const REST: &[(&str, u32)] = &[("F11", 87), ("F12", 88), ("NumpadEnter", 96), ("ControlRight", 97), ("PrintScreen", 99), ("AltRight", 100), ("Home", 102), ("ArrowUp", 103), ("PageUp", 104), ("ArrowLeft", 105), ("ArrowRight", 106), ("End", 107), ("ArrowDown", 108), ("PageDown", 109), ("Insert", 110), ("Delete", 111), ("Pause", 119), ("MetaLeft", 125), ("MetaRight", 126), ("ContextMenu", 127),
    ("ctrl", 29), ("control", 29), ("shift", 42), ("alt", 56), ("option", 56), ("meta", 125), ("super", 125), ("cmd", 125), ("win", 125), ("return", 28), ("esc", 1), ("del", 111), ("up", 103), ("down", 108), ("left", 105), ("right", 106), ("pgup", 104), ("page_up", 104), ("pgdn", 109), ("page_down", 109)];
const ROWS: &[(u32, &str, &str)] = &[(41, "`", "~"), (2, "1234567890-=", "!@#$%^&*()_+"), (15, "\t", ""), (16, "qwertyuiop[]", "QWERTYUIOP{}"), (28, "\n", ""), (30, "asdfghjkl;'", "ASDFGHJKL:\""), (43, "\\zxcvbnm,./", "|ZXCVBNM<>?"), (57, " ", "")]; // gitleaks:allow, keyboard rows

/// Evdev code, and whether Shift is needed.
pub fn char_key(ch: char) -> Result<(u32, bool), String> {
    for (first, plain, shifted) in ROWS { for (row, shift) in [(plain, false), (shifted, true)] { if let Some(i) = row.chars().position(|c| c == ch) { return Ok((first + i as u32, shift)); } } }
    Err(format!("no key for {ch:?} on a US keyboard: use write_file, or paste"))
}
/// `ctrl+shift+t`, `Enter`, `F5` or `a` as evdev codes, modifiers first.
pub fn chord(s: &str) -> Result<Vec<u32>, String> {
    let (mut out, parts) = (vec![], if s == "+" { vec!["+"] } else { s.split('+').collect() });
    for p in parts {
        let named = FIRST.split(' ').position(|n| n.eq_ignore_ascii_case(p)).map(|i| i as u32 + 1).or_else(|| REST.iter().find(|k| k.0.eq_ignore_ascii_case(p)).map(|k| k.1));
        let mut c = p.chars();
        match (named, c.next(), c.next()) { (Some(k), ..) => out.push(k), (None, Some(ch), None) => { let (k, shift) = char_key(ch)?; if shift { out.push(42); } out.push(k); } _ => return Err(format!("unknown key: {p:?}")) }
    }
    Ok(out)
}
#[cfg(test)]
mod tests {
    use super::*;
    #[test] fn keys() { assert_eq!(chord("ctrl+shift+t").unwrap(), [29, 42, 20]); assert_eq!(chord("A").unwrap(), [42, 30]); assert_eq!(chord("?").unwrap(), [42, 53]); assert_eq!(chord("+").unwrap(), [42, 13]); assert_eq!(char_key('M').unwrap(), (50, true)); assert_eq!(char_key('|').unwrap(), (43, true)); assert!(char_key('é').is_err()); assert!(chord("nope").is_err()); }
}
