use std::{
    ffi::OsString,
    os::windows::{ffi::OsStringExt, io::AsRawHandle},
    path::{Path, PathBuf},
    time::Duration,
};

use anyhow::{Context, Result, ensure};
use tokio::{
    io::{AsyncReadExt, AsyncWriteExt},
    net::windows::named_pipe::{ClientOptions, NamedPipeClient},
};
use windows::{
    Win32::{
        Foundation::{ERROR_PIPE_BUSY, HANDLE},
        Security::{EqualSid, GetTokenInformation, TOKEN_QUERY, TOKEN_USER, TokenUser},
        System::{
            Pipes::{GetNamedPipeServerProcessId, WaitNamedPipeW},
            Threading::{
                GetCurrentProcess, OpenProcess, OpenProcessToken, PROCESS_NAME_WIN32,
                PROCESS_QUERY_LIMITED_INFORMATION, QueryFullProcessImageNameW,
            },
        },
    },
    core::{HSTRING, Owned, PWSTR},
};

const START: &str = "Open VRCXtra, sign in and reconnect.";
const MAX_REQUEST: usize = 16 * 1024 * 1024;

pub(crate) fn available(name: &str) -> bool {
    // SAFETY: The HSTRING owns the terminated name for the duration of the call.
    unsafe { WaitNamedPipeW(&HSTRING::from(name), 1).as_bool() }
}

#[repr(C)]
#[derive(Default)]
struct Owner {
    user: TOKEN_USER,
    sid: [u64; 9],
}

fn owner(process: HANDLE) -> windows::core::Result<Box<Owner>> {
    let mut token = HANDLE::default();
    let mut result = Box::<Owner>::default();
    let mut used = 0;
    let capacity = u32::try_from(size_of::<Owner>()).expect("Owner holds a single token user");
    // SAFETY: Both handles live through the query. The box holds TOKEN_USER and its SID.
    unsafe {
        OpenProcessToken(process, TOKEN_QUERY, &raw mut token)?;
        let token = Owned::new(token);
        GetTokenInformation(
            *token,
            TokenUser,
            Some((&raw mut *result).cast()),
            capacity,
            &raw mut used,
        )?;
    }
    Ok(result)
}

fn verify(pipe: &NamedPipeClient, expected: &Path) -> Result<()> {
    let mut pid = 0;
    let mut path = vec![0u16; 32768];
    let mut length = u32::try_from(path.len())?;
    // SAFETY: The borrowed pipe, owned process and buffers stay alive through the calls.
    unsafe {
        GetNamedPipeServerProcessId(HANDLE(pipe.as_raw_handle()), &raw mut pid)?;
        let server = Owned::new(OpenProcess(PROCESS_QUERY_LIMITED_INFORMATION, false, pid)?);
        QueryFullProcessImageNameW(
            *server,
            PROCESS_NAME_WIN32,
            PWSTR(path.as_mut_ptr()),
            &raw mut length,
        )?;
        let local = owner(GetCurrentProcess())?;
        let peer = owner(*server)?;
        EqualSid(local.user.User.Sid, peer.user.User.Sid)?;
    }
    let actual = PathBuf::from(OsString::from_wide(&path[..usize::try_from(length)?]));
    ensure!(
        crate::state::same_path(&actual, expected),
        "Unexpected companion path."
    );
    Ok(())
}

pub(crate) async fn request(
    name: &str,
    expected: &Path,
    bytes: &[u8],
    max_reply: usize,
) -> Result<Vec<u8>> {
    ensure!(
        bytes.len() <= MAX_REQUEST,
        "This image is too large for VRCXtra."
    );
    let exchange = async {
        let mut pipe = loop {
            match ClientOptions::new().open(name) {
                Ok(pipe) => break pipe,
                Err(error) if error.raw_os_error() == i32::try_from(ERROR_PIPE_BUSY.0).ok() => {
                    tokio::time::sleep(Duration::from_millis(30)).await;
                }
                Err(error) => return Err(error).context(START),
            }
        };
        verify(&pipe, expected).context("Couldn't verify the installed VRCXtra app.")?;
        pipe.write_u32_le(u32::try_from(bytes.len())?).await?;
        pipe.write_all(bytes).await?;
        let size = usize::try_from(pipe.read_u32_le().await?)?;
        ensure!(
            (1..=max_reply).contains(&size),
            "Invalid reply size from VRCXtra."
        );
        let mut reply = vec![0; size];
        pipe.read_exact(&mut reply).await?;
        Ok(reply)
    };
    tokio::time::timeout(Duration::from_secs(45), exchange)
        .await
        .context("VRCXtra didn’t respond. Reconnect and check your inventory.")?
}
