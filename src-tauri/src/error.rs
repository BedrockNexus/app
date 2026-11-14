use serde::{Serialize, Serializer};

/// Errors returned to the frontend as plain, user-readable strings.
#[derive(Debug, thiserror::Error)]
pub enum Error {
    #[error("Minecraft Bedrock wasn't found on this PC. Open the game once, then try again.")]
    MinecraftNotFound,
    #[error("That download link isn't from BedrockNexus.")]
    UntrustedUrl,
    #[error("The download failed: {0}")]
    Download(String),
    #[error("The file doesn't match its checksum, so it wasn't installed. Try again.")]
    ChecksumMismatch,
    #[error("The file is larger than BedrockNexus allows.")]
    TooLarge,
    #[error("This file has no Minecraft packs in it.")]
    NoPacks,
    #[error("The file isn't a valid pack: {0}")]
    InvalidArchive(String),
    #[error("That folder isn't a pack this app can manage.")]
    NotAPack,
    #[error("{0}")]
    Io(#[from] std::io::Error),
    #[error("{0}")]
    Other(String),
}

impl From<zip::result::ZipError> for Error {
    fn from(error: zip::result::ZipError) -> Self {
        Error::InvalidArchive(error.to_string())
    }
}

impl From<reqwest::Error> for Error {
    fn from(error: reqwest::Error) -> Self {
        Error::Download(error.without_url().to_string())
    }
}

impl From<tauri::Error> for Error {
    fn from(error: tauri::Error) -> Self {
        Error::Other(error.to_string())
    }
}

impl Serialize for Error {
    fn serialize<S: Serializer>(&self, serializer: S) -> std::result::Result<S::Ok, S::Error> {
        serializer.serialize_str(&self.to_string())
    }
}

pub type Result<T> = std::result::Result<T, Error>;
