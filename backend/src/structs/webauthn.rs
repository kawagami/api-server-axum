use chrono::{DateTime, Utc};
use serde::{Deserialize, Serialize};
use webauthn_rs::prelude::{
    PublicKeyCredential, RegisterPublicKeyCredential, RequestChallengeResponse,
};

/// `GET /admin/auth/passkeys` 的一筆；不含公鑰與 credential_id
#[derive(Serialize, sqlx::FromRow)]
#[cfg_attr(test, derive(ts_rs::TS), ts(export))]
pub struct PasskeyListItem {
    pub id: i64,
    pub label: String,
    pub created_at: DateTime<Utc>,
    pub last_used_at: Option<DateTime<Utc>>,
}

#[derive(Deserialize)]
pub struct PasskeyRegisterFinishData {
    pub label: String,
    pub credential: RegisterPublicKeyCredential,
}

#[derive(Serialize)]
pub struct PasskeyLoginBeginResponse {
    pub auth_id: String,
    pub options: RequestChallengeResponse,
}

#[derive(Deserialize)]
pub struct PasskeyLoginFinishData {
    pub auth_id: String,
    pub credential: PublicKeyCredential,
}
