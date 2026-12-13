//! Adds one DLL to a Windows exe's import table, so Windows loads it with
//! the game. The file keeps every byte it had; a new section at the end holds
//! a longer copy of the import table and the header points at that one.

use std::fs::{File, OpenOptions};
use std::io::{Read, Seek, SeekFrom, Write};
use std::path::Path;

use crate::error::{Error, Result};

const DESCRIPTOR: usize = 20;
const SECTION_HEADER: usize = 40;
const SECTION_NAME: &[u8; 8] = b".bnxldr\0";
/// Readable, writable, initialised data: Windows fills in the addresses.
const CHARACTERISTICS: u32 = 0xC000_0040;
const MAX_IMPORTS: usize = 1024;

fn bad() -> Error {
    Error::Other("The game's exe isn't one this app can add mods to.".into())
}

fn u16_at(bytes: &[u8], at: usize) -> Result<u16> {
    let slice = bytes.get(at..at + 2).ok_or_else(bad)?;
    Ok(u16::from_le_bytes([slice[0], slice[1]]))
}

fn u32_at(bytes: &[u8], at: usize) -> Result<u32> {
    let slice = bytes.get(at..at + 4).ok_or_else(bad)?;
    Ok(u32::from_le_bytes([slice[0], slice[1], slice[2], slice[3]]))
}

fn put(bytes: &mut [u8], at: usize, value: &[u8]) -> Result<()> {
    bytes
        .get_mut(at..at + value.len())
        .ok_or_else(bad)?
        .copy_from_slice(value);
    Ok(())
}

fn align(value: u64, to: u32) -> Result<u64> {
    if !to.is_power_of_two() {
        return Err(bad());
    }
    Ok(value.next_multiple_of(to as u64))
}

struct Section {
    address: u32,
    size: u32,
    raw_size: u32,
    raw: u32,
}

struct Image {
    /// Everything up to the first section.
    headers: Vec<u8>,
    /// Offsets into `headers`.
    count_at: usize,
    optional: usize,
    table: usize,
    sections: Vec<Section>,
}

const SECTION_ALIGNMENT: usize = 32;
const FILE_ALIGNMENT: usize = 36;
const IMAGE_SIZE: usize = 56;
const CHECKSUM: usize = 64;
const DIRECTORIES: usize = 112;
const IMPORT: usize = DIRECTORIES + 8;
const SECURITY: usize = DIRECTORIES + 8 * 4;
const BOUND_IMPORT: usize = DIRECTORIES + 8 * 11;

impl Image {
    fn read(file: &mut File) -> Result<Image> {
        let mut start = vec![0u8; 4096];
        file.seek(SeekFrom::Start(0))?;
        let read = read_up_to(file, &mut start)?;
        start.truncate(read);
        if start.get(..2) != Some(b"MZ") {
            return Err(bad());
        }
        let pe = u32_at(&start, 0x3c)? as usize;
        if start.get(pe..pe.saturating_add(4)) != Some(b"PE\0\0") {
            return Err(bad());
        }
        let count_at = pe + 6;
        let count = u16_at(&start, count_at)? as usize;
        let optional = pe + 24;
        // x64 only, with the usual 16 directories.
        if u16_at(&start, pe + 4)? != 0x8664
            || u16_at(&start, optional)? != 0x20b
            || u32_at(&start, optional + DIRECTORIES - 4)? < 12
        {
            return Err(bad());
        }
        let table = optional + u16_at(&start, pe + 20)? as usize;
        let headers_size = u32_at(&start, optional + 60)? as usize;
        if headers_size < table + count * SECTION_HEADER || headers_size > 1024 * 1024 {
            return Err(bad());
        }
        let mut headers = vec![0u8; headers_size];
        file.seek(SeekFrom::Start(0))?;
        file.read_exact(&mut headers)?;
        let sections = (0..count)
            .map(|index| {
                let at = table + index * SECTION_HEADER;
                Ok(Section {
                    size: u32_at(&headers, at + 8)?,
                    address: u32_at(&headers, at + 12)?,
                    raw_size: u32_at(&headers, at + 16)?,
                    raw: u32_at(&headers, at + 20)?,
                })
            })
            .collect::<Result<Vec<_>>>()?;
        Ok(Image {
            headers,
            count_at,
            optional,
            table,
            sections,
        })
    }

    fn offset(&self, address: u32) -> Result<u64> {
        self.sections
            .iter()
            .find(|s| address >= s.address && address - s.address < s.raw_size)
            .map(|s| s.raw as u64 + (address - s.address) as u64)
            .ok_or_else(bad)
    }

    fn field(&self, at: usize) -> Result<u32> {
        u32_at(&self.headers, self.optional + at)
    }

    /// The import descriptors, without the empty one that ends them.
    fn imports(&self, file: &mut File) -> Result<Vec<[u8; DESCRIPTOR]>> {
        let mut found = Vec::new();
        file.seek(SeekFrom::Start(self.offset(self.field(IMPORT)?)?))?;
        loop {
            let mut entry = [0u8; DESCRIPTOR];
            file.read_exact(&mut entry)?;
            if u32_at(&entry, 12)? == 0 {
                return Ok(found);
            }
            found.push(entry);
            if found.len() > MAX_IMPORTS {
                return Err(bad());
            }
        }
    }

    fn dll_name(&self, file: &mut File, entry: &[u8; DESCRIPTOR]) -> Result<String> {
        file.seek(SeekFrom::Start(self.offset(u32_at(entry, 12)?)?))?;
        let mut name = vec![0u8; 260];
        let read = read_up_to(file, &mut name)?;
        name.truncate(read);
        let end = name.iter().position(|&byte| byte == 0).ok_or_else(bad)?;
        Ok(String::from_utf8_lossy(&name[..end]).into_owned())
    }
}

fn read_up_to(file: &mut File, buffer: &mut [u8]) -> Result<usize> {
    let mut total = 0;
    while total < buffer.len() {
        match file.read(&mut buffer[total..])? {
            0 => break,
            read => total += read,
        }
    }
    Ok(total)
}

/// The DLLs an exe loads, in order.
pub fn imported_dlls(exe: &Path) -> Result<Vec<String>> {
    let mut file = File::open(exe)?;
    let image = Image::read(&mut file)?;
    let entries = image.imports(&mut file)?;
    entries
        .iter()
        .map(|entry| image.dll_name(&mut file, entry))
        .collect()
}

/// Makes `exe` load `dll` (through its export `symbol`) at start. Returns
/// false when it already does.
pub fn add_import(exe: &Path, dll: &str, symbol: &str) -> Result<bool> {
    if imported_dlls(exe)?
        .iter()
        .any(|name| name.eq_ignore_ascii_case(dll))
    {
        return Ok(false);
    }
    let mut file = OpenOptions::new().read(true).write(true).open(exe)?;
    let mut image = Image::read(&mut file)?;
    let imports = image.imports(&mut file)?;

    // Room for one more section header before the first section's data.
    let header_at = image.table + image.sections.len() * SECTION_HEADER;
    let free = image.headers.get(header_at..header_at + SECTION_HEADER);
    if !free.is_some_and(|bytes| bytes.iter().all(|&byte| byte == 0)) {
        return Err(bad());
    }

    let section_alignment = image.field(SECTION_ALIGNMENT)?;
    let file_alignment = image.field(FILE_ALIGNMENT)?;
    let end = image
        .sections
        .iter()
        .map(|s| s.address as u64 + s.size.max(s.raw_size) as u64)
        .max()
        .ok_or_else(bad)?;
    let address = u32::try_from(align(end, section_alignment)?).map_err(|_| bad())?;
    let length = file.seek(SeekFrom::End(0))?;
    let raw = u32::try_from(align(length, file_alignment)?).map_err(|_| bad())?;

    // The section: descriptors, the two address lists, then the names.
    let descriptors = (imports.len() + 2) * DESCRIPTOR;
    let lookup = descriptors.next_multiple_of(8);
    let addresses = lookup + 16;
    let hint = addresses + 16;
    let name = (hint + 2 + symbol.len() + 1).next_multiple_of(2);
    let used = name + dll.len() + 1;
    let mut data = vec![0u8; align(used as u64, file_alignment)? as usize];
    for (index, entry) in imports.iter().enumerate() {
        put(&mut data, index * DESCRIPTOR, entry)?;
    }
    let rva = |offset: usize| address + offset as u32;
    let new = imports.len() * DESCRIPTOR;
    put(&mut data, new, &rva(lookup).to_le_bytes())?;
    put(&mut data, new + 12, &rva(name).to_le_bytes())?;
    put(&mut data, new + 16, &rva(addresses).to_le_bytes())?;
    put(&mut data, lookup, &(rva(hint) as u64).to_le_bytes())?;
    put(&mut data, addresses, &(rva(hint) as u64).to_le_bytes())?;
    put(&mut data, hint + 2, symbol.as_bytes())?;
    put(&mut data, name, dll.as_bytes())?;

    let count = image.sections.len() as u16 + 1;
    let (count_at, optional) = (image.count_at, image.optional);
    let image_size = align(address as u64 + used as u64, section_alignment)? as u32;
    let headers = &mut image.headers;
    put(headers, header_at, SECTION_NAME)?;
    put(headers, header_at + 8, &(used as u32).to_le_bytes())?;
    put(headers, header_at + 12, &address.to_le_bytes())?;
    put(headers, header_at + 16, &(data.len() as u32).to_le_bytes())?;
    put(headers, header_at + 20, &raw.to_le_bytes())?;
    put(headers, header_at + 36, &CHARACTERISTICS.to_le_bytes())?;
    put(headers, count_at, &count.to_le_bytes())?;
    put(headers, optional + IMAGE_SIZE, &image_size.to_le_bytes())?;
    put(headers, optional + CHECKSUM, &[0; 4])?;
    put(headers, optional + IMPORT, &address.to_le_bytes())?;
    put(
        headers,
        optional + IMPORT + 4,
        &(descriptors as u32).to_le_bytes(),
    )?;
    // Microsoft's signature doesn't cover a changed file.
    put(headers, optional + SECURITY, &[0; 8])?;
    put(headers, optional + BOUND_IMPORT, &[0; 8])?;

    // The section goes in first: until the header points at it, the exe
    // still works as it was.
    file.seek(SeekFrom::Start(raw as u64))?;
    file.write_all(&data)?;
    file.flush()?;
    file.seek(SeekFrom::Start(0))?;
    file.write_all(headers)?;
    file.sync_all()?;
    Ok(true)
}

#[cfg(all(test, windows))]
mod tests {
    use super::*;

    #[test]
    fn adds_an_import_once_and_the_exe_still_runs() {
        let dir = tempfile::tempdir().unwrap();
        let exe = dir.path().join("where.exe");
        std::fs::copy(r"C:\Windows\System32\where.exe", &exe).unwrap();
        let before = imported_dlls(&exe).unwrap();

        // winmm.dll is on every PC and this exe doesn't use it.
        assert!(add_import(&exe, "winmm.dll", "timeGetTime").unwrap());
        let after = imported_dlls(&exe).unwrap();
        assert_eq!(after.len(), before.len() + 1);
        assert_eq!(after.last().unwrap(), "winmm.dll");
        assert!(!add_import(&exe, "WINMM.dll", "timeGetTime").unwrap());

        let output = std::process::Command::new(&exe)
            .arg("cmd.exe")
            .output()
            .unwrap();
        assert!(output.status.success());
    }

    #[test]
    fn leaves_files_that_are_not_an_exe_alone() {
        let dir = tempfile::tempdir().unwrap();
        let file = dir.path().join("a.exe");
        std::fs::write(&file, b"MZ but not really").unwrap();
        assert!(add_import(&file, "a.dll", "b").is_err());
        assert_eq!(std::fs::read(&file).unwrap(), b"MZ but not really");
    }
}
