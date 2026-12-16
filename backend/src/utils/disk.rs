use std::{ffi::CString, io, os::unix::ffi::OsStrExt, path::Path};

/// 路徑所在檔案系統的空間，單位 bytes
pub struct DiskSpace {
    pub total: u64,
    /// 全部剩餘（含只給 root 用的保留區）
    pub free: u64,
    /// 一般使用者實際可用的剩餘
    pub available: u64,
}

pub fn disk_space(path: &Path) -> io::Result<DiskSpace> {
    let c_path = CString::new(path.as_os_str().as_bytes())
        .map_err(|e| io::Error::new(io::ErrorKind::InvalidInput, e))?;
    // SAFETY: statvfs 是純 C 結構，全零是合法初值；指標都指向這裡還活著的區域變數
    let mut stat: libc::statvfs = unsafe { std::mem::zeroed() };
    if unsafe { libc::statvfs(c_path.as_ptr(), &mut stat) } != 0 {
        return Err(io::Error::last_os_error());
    }
    let frsize = stat.f_frsize as u64;
    Ok(DiskSpace {
        total: stat.f_blocks as u64 * frsize,
        free: stat.f_bfree as u64 * frsize,
        available: stat.f_bavail as u64 * frsize,
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn reports_consistent_numbers() {
        let d = disk_space(Path::new("/")).unwrap();
        assert!(d.total > 0);
        assert!(d.available <= d.free && d.free <= d.total);
        assert!(disk_space(Path::new("/no/such/path")).is_err());
    }
}
