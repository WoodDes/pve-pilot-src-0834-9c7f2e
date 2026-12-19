use imagesize::ImageType;
use sha2::{Digest, Sha256};
use std::io::{Read, Write};
use std::path::{Path, PathBuf};

const MAX_BYTES: u64 = 32 * 1024 * 1024;

fn inspect(bytes: &[u8]) -> Result<String, String> {
    let ext = match imagesize::image_type(bytes) {
        Ok(ImageType::Png) => "png",
        Ok(ImageType::Jpeg) => "jpg",
        Ok(ImageType::Webp) => "webp",
        _ => return Err("Выберите PNG, JPEG или WebP".into()),
    };
    let size = imagesize::blob_size(bytes).map_err(|_| "Не удалось прочитать размеры карты")?;
    if size.width == 0 || size.height == 0 || size.width > 8192 || size.height > 8192
        || size.width * size.height > 32 * 1024 * 1024 {
        return Err("Карта превышает 8192 пикселя по стороне или 32 Мп".into());
    }
    if (ext == "webp" && bytes.get(12..16) == Some(b"VP8X") && bytes.get(20).is_some_and(|b| b & 2 != 0))
        || (ext == "png" && bytes.windows(4).any(|b| b == b"acTL")) {
        return Err("Выберите статичную карту".into());
    }
    let hash: String = Sha256::digest(bytes).iter().map(|b| format!("{b:02x}")).collect();
    Ok(format!("{hash}.{ext}"))
}

fn read(path: &Path) -> Result<Vec<u8>, String> {
    let file = std::fs::File::open(path).map_err(|e| format!("Чтение карты. {e}"))?;
    let meta = file.metadata().map_err(|e| e.to_string())?;
    if !meta.is_file() || meta.len() > MAX_BYTES { return Err("Нужен файл карты до 32 МиБ".into()); }
    let mut bytes = Vec::with_capacity(meta.len() as usize);
    file.take(MAX_BYTES + 1).read_to_end(&mut bytes).map_err(|e| e.to_string())?;
    if bytes.len() as u64 > MAX_BYTES { return Err("Карта больше 32 МиБ".into()); }
    Ok(bytes)
}

pub fn import(root: &Path, picked: &Path) -> Result<String, String> {
    let bytes = read(picked)?;
    let id = inspect(&bytes)?;
    let dir = root.join("map-images");
    std::fs::create_dir_all(&dir).map_err(|e| e.to_string())?;
    let mut file = tempfile::NamedTempFile::new_in(&dir).map_err(|e| e.to_string())?;
    file.write_all(&bytes).map_err(|e| e.to_string())?;
    file.as_file().sync_all().map_err(|e| e.to_string())?;
    file.persist(dir.join(&id)).map_err(|e| e.to_string())?;
    Ok(id)
}

pub fn resolve(root: &Path, id: &str) -> Result<PathBuf, String> {
    let valid = id.split_once('.').is_some_and(|(hash, ext)| hash.len() == 64
        && hash.bytes().all(|c| c.is_ascii_hexdigit()) && matches!(ext, "jpg" | "png" | "webp"));
    if !valid { return Err("Выберите файл карты заново, чтобы сохранить калибровку".into()); }
    let path = root.join("map-images").join(id);
    if inspect(&read(&path)?)? != id { return Err("Файл карты изменился. Выберите его заново".into()); }
    Ok(path)
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn selected_raster_is_independent_of_original_and_revalidated_on_load() {
        let tmp = tempfile::tempdir().unwrap();
        let src = tmp.path().join("picture.png");
        std::fs::write(&src, include_bytes!("../icons/32x32.png")).unwrap();
        let id = import(tmp.path(), &src).unwrap();
        std::fs::write(&src, b"<svg/>").unwrap();
        assert!(import(tmp.path(), &src).is_err());
        assert!(resolve(tmp.path(), src.to_str().unwrap()).is_err());
        let local = resolve(tmp.path(), &id).unwrap();
        std::fs::write(local, include_bytes!("../icons/128x128.png")).unwrap();
        assert!(resolve(tmp.path(), &id).is_err());
        let mut huge = include_bytes!("../icons/32x32.png").to_vec();
        huge[16..20].copy_from_slice(&9000u32.to_be_bytes());
        assert!(inspect(&huge).is_err());
    }
}
