//! Keep the config file's comments and layout when a new document replaces
//! it through the API (#320).
//!
//! `GET /api/v1/config` returns the file parsed and written out again, so
//! a client that reads it, changes a value and sends it back submits a
//! document without the user's comments, blank lines or key order.
//! [`keep_layout`] applies the submitted document's values onto the file as
//! it is on disk ([`toml_edit::DocumentMut`]) instead:
//! - a key in both keeps its comments and position, and its value keeps its
//!   formatting when it didn't change;
//! - a key the submitted document leaves out is removed;
//! - a new key is added, unless leaving it out means the same config (a
//!   default written out by the round trip);
//! - `[[dmr.networks]]` entries are matched by `name`, then by position, so
//!   reordering networks keeps each one's comments.
//!
//! The result must load to the same [`Config`] as the submitted document;
//! if it doesn't, the submitted document is used as it is.

use std::borrow::Cow;

use toml_edit::{ArrayOfTables, Decor, DocumentMut, Item, Key, Table, Value};

use crate::Config;

/// One step of the path to a key added while merging.
#[derive(Debug, Clone)]
enum Seg {
    Key(String),
    Index(usize),
}

/// Keys added while merging: the path of their table and the key.
type Added = Vec<(Vec<Seg>, String)>;

/// `submitted` written onto the layout of `stored` (the config file now):
/// the text to save. Borrows `submitted` when there is no stored file, when
/// either document doesn't load, or when the merge would change the config.
#[must_use]
pub fn keep_layout<'a>(stored: Option<&str>, submitted: &'a str) -> Cow<'a, str> {
    let Some(stored) = stored else {
        return Cow::Borrowed(submitted);
    };
    let (Ok(want), Ok(mut doc), Ok(new)) = (
        toml::from_str::<Config>(submitted),
        stored.parse::<DocumentMut>(),
        submitted.parse::<DocumentMut>(),
    ) else {
        return Cow::Borrowed(submitted);
    };
    let mut added = Vec::new();
    merge_table(
        doc.as_table_mut(),
        new.as_table(),
        &mut Vec::new(),
        &mut added,
    );
    // Leave out every added key that changes nothing, deepest first, so the
    // round trip's defaults don't land in the file.
    for (parent, key) in added.iter().rev() {
        let removed = table_at(doc.as_table_mut(), parent).and_then(|t| t.remove(key));
        // Needed after all: put it back (added keys come last anyway).
        if let Some(item) = removed
            && !loads_to(&doc, &want)
            && let Some(t) = table_at(doc.as_table_mut(), parent)
        {
            t.insert(key, item);
        }
    }
    if loads_to(&doc, &want) {
        Cow::Owned(doc.to_string())
    } else {
        Cow::Borrowed(submitted) // coverage: ignore safety net: no known document merges to a different config
    }
}

fn loads_to(doc: &DocumentMut, want: &Config) -> bool {
    toml::from_str::<Config>(&doc.to_string()).is_ok_and(|c| c == *want)
}

/// The table at `path` below `table`.
fn table_at<'t>(mut table: &'t mut Table, path: &[Seg]) -> Option<&'t mut Table> {
    let mut steps = path.iter().peekable();
    while let Some(step) = steps.next() {
        let Seg::Key(key) = step else {
            return None;
        };
        table = match (table.get_mut(key)?, steps.peek()) {
            (Item::ArrayOfTables(entries), Some(Seg::Index(i))) => {
                let i = *i;
                steps.next();
                entries.get_mut(i)?
            }
            (Item::Table(t), _) => t,
            _ => return None,
        };
    }
    Some(table)
}

/// Whether a comment is in `decor`.
fn has_comment(decor: &Decor) -> bool {
    [decor.prefix(), decor.suffix()]
        .into_iter()
        .flatten()
        .any(|raw| raw.as_str().is_some_and(|s| s.contains('#')))
}

/// `old`'s decor, unless `new` brings a comment of its own (a document
/// written by hand rather than read back from the API).
fn pick_decor(old: &Decor, new: &Decor) -> Decor {
    if has_comment(new) {
        new.clone()
    } else {
        old.clone()
    }
}

fn merge_table(old: &mut Table, new: &Table, path: &mut Vec<Seg>, added: &mut Added) {
    let gone: Vec<String> = old
        .iter()
        .map(|(k, _)| k.to_owned())
        .filter(|k| !new.contains_key(k))
        .collect();
    for key in gone {
        old.remove(&key);
    }
    for (key, new_item) in new {
        path.push(Seg::Key(key.to_owned()));
        if let Some(old_item) = old.get_mut(key) {
            merge_item(old_item, new_item, path, added);
            if let (Some(mut old_key), Some(new_key)) = (old.key_mut(key), new.key(key))
                && has_comment(new_key.leaf_decor())
            {
                *old_key.leaf_decor_mut() = new_key.leaf_decor().clone();
            }
        } else {
            let mut item = new_item.clone();
            unposition(&mut item);
            let formatted = new.key(key).cloned().unwrap_or_else(|| Key::new(key));
            old.insert_formatted(&formatted, item);
            added.push((path[..path.len() - 1].to_vec(), key.to_owned()));
        }
        path.pop();
    }
}

/// Clear the document positions an item brings from the submitted
/// document, so it is written after the stored table before it.
fn unposition(item: &mut Item) {
    match item {
        Item::Table(t) => unposition_table(t),
        Item::ArrayOfTables(a) => a.iter_mut().for_each(unposition_table),
        Item::None | Item::Value(_) => {}
    }
}

fn unposition_table(table: &mut Table) {
    table.set_position(None);
    for (_, child) in table.iter_mut() {
        unposition(child);
    }
}

fn merge_item(old: &mut Item, new: &Item, path: &mut Vec<Seg>, added: &mut Added) {
    match (&mut *old, new) {
        (Item::Table(o), Item::Table(n)) => {
            *o.decor_mut() = pick_decor(o.decor(), n.decor());
            merge_table(o, n, path, added);
        }
        // The file writes the table inline (`beacons = { ... }`): keep it so.
        (Item::Value(o), Item::Table(n)) if o.is_inline_table() => {
            merge_value(o, &Value::InlineTable(n.clone().into_inline_table()));
        }
        (Item::Value(o), Item::Value(n)) => merge_value(o, n),
        (Item::ArrayOfTables(o), Item::ArrayOfTables(n)) => merge_tables(o, n, path, added),
        _ => {
            let mut item = new.clone();
            unposition(&mut item);
            *old = item;
        }
    }
}

fn merge_value(old: &mut Value, new: &Value) {
    let decor = pick_decor(old.decor(), new.decor());
    if !same_value(old, new) {
        *old = new.clone();
    }
    *old.decor_mut() = decor;
}

/// Whether two values are equal, whatever their formatting.
fn same_value(a: &Value, b: &Value) -> bool {
    match (a, b) {
        (Value::String(x), Value::String(y)) => x.value() == y.value(),
        (Value::Integer(x), Value::Integer(y)) => x.value() == y.value(),
        (Value::Float(x), Value::Float(y)) => x.value().to_bits() == y.value().to_bits(),
        (Value::Boolean(x), Value::Boolean(y)) => x.value() == y.value(),
        (Value::Datetime(x), Value::Datetime(y)) => x.value() == y.value(),
        (Value::Array(x), Value::Array(y)) => {
            x.len() == y.len() && x.iter().zip(y.iter()).all(|(a, b)| same_value(a, b))
        }
        (Value::InlineTable(x), Value::InlineTable(y)) => {
            x.len() == y.len()
                && x.iter()
                    .all(|(k, v)| y.get(k).is_some_and(|w| same_value(v, w)))
        }
        _ => false,
    }
}

/// The `name` of an array entry, for matching networks.
fn entry_name(table: &Table) -> Option<&str> {
    table.get("name").and_then(Item::as_str)
}

fn merge_tables(
    old: &mut ArrayOfTables,
    new: &ArrayOfTables,
    path: &mut Vec<Seg>,
    added: &mut Added,
) {
    let mut pool: Vec<Option<Table>> = old.iter().cloned().map(Some).collect();
    // The stored entries' positions, in file order, handed out in the new
    // order: the file then lists the entries in the submitted order.
    let mut positions: Vec<isize> = old.iter().filter_map(Table::position).collect();
    positions.sort_unstable();
    let mut positions = positions.into_iter();
    let new_names: Vec<&str> = new.iter().filter_map(entry_name).collect();
    let mut merged = ArrayOfTables::new();
    for (i, entry) in new.iter().enumerate() {
        let by_name = entry_name(entry).and_then(|name| {
            pool.iter()
                .position(|t| t.as_ref().and_then(entry_name) == Some(name))
        });
        // By position only an entry no submitted entry claims by name: one
        // renamed in place keeps its comments, a moved one goes with its name.
        let by_index = pool
            .get(i)
            .and_then(Option::as_ref)
            .filter(|t| entry_name(t).is_none_or(|name| !new_names.contains(&name)))
            .map(|_| i);
        path.push(Seg::Index(i));
        let table = if let Some(mut table) = by_name.or(by_index).and_then(|j| pool[j].take()) {
            *table.decor_mut() = pick_decor(table.decor(), entry.decor());
            merge_table(&mut table, entry, path, added);
            table.set_position(positions.next());
            table
        } else {
            let mut table = entry.clone();
            unposition_table(&mut table);
            table
        };
        path.pop();
        merged.push(table);
    }
    *old = merged;
}

#[cfg(test)]
mod tests;
