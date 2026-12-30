use aes_gcm::aead::{Aead, KeyInit, Payload};
use aes_gcm::{Aes256Gcm, Nonce};
use base64::{engine::general_purpose::{STANDARD as B64, URL_SAFE_NO_PAD as B64URL}, Engine};
use serde::{Deserialize, Serialize};
use uuid::Uuid;

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct EncryptedEnvelope {
    pub v: u8,
    pub iv: String,
    pub ct: String,
}

/// 生成 48 字符 URL 安全高熵随机房间 ID（256+ bit 熵源）
pub fn generate_room_id() -> String {
    let mut bytes = [0u8; 32];
    bytes[..16].copy_from_slice(Uuid::new_v4().as_bytes());
    bytes[16..].copy_from_slice(Uuid::new_v4().as_bytes());
    B64URL.encode(bytes)
}

/// 生成 32 字节（256-bit）AES-256-GCM 对称密钥（Base64URL 无填充编码）
pub fn generate_e2ee_key() -> String {
    let mut key = [0u8; 32];
    key[..16].copy_from_slice(Uuid::new_v4().as_bytes());
    key[16..].copy_from_slice(Uuid::new_v4().as_bytes());
    B64URL.encode(key)
}

pub fn decode_e2ee_key(key_b64url: &str) -> Result<[u8; 32], String> {
    let raw = B64URL
        .decode(key_b64url.trim())
        .map_err(|e| format!("E2EE 密钥格式无效：{}", e))?;
    if raw.len() != 32 {
        return Err("E2EE 密钥长度必须为 32 字节".to_string());
    }
    let mut arr = [0u8; 32];
    arr.copy_from_slice(&raw);
    Ok(arr)
}

/// 使用 AES-256-GCM 加密明文字节，AAD 绑定 roomId 防止跨房间重放
pub fn encrypt_frame(
    key: &[u8; 32],
    room_id: &str,
    plaintext: &[u8],
) -> Result<String, String> {
    let cipher = Aes256Gcm::new_from_slice(key).map_err(|_| "初始化加密器失败".to_string())?;
    let mut iv_bytes = [0u8; 12];
    iv_bytes.copy_from_slice(&Uuid::new_v4().as_bytes()[..12]);
    let nonce = Nonce::from_slice(&iv_bytes);

    let ciphertext = cipher
        .encrypt(
            nonce,
            Payload {
                msg: plaintext,
                aad: room_id.as_bytes(),
            },
        )
        .map_err(|_| "AES-256-GCM 加密失败".to_string())?;

    let env = EncryptedEnvelope {
        v: 1,
        iv: B64.encode(iv_bytes),
        ct: B64.encode(ciphertext),
    };
    serde_json::to_string(&env).map_err(|e| format!("序列化加密帧失败：{}", e))
}

/// 解密来自中继的 AES-256-GCM 帧，校验完整性标签与 roomId AAD
pub fn decrypt_frame(
    key: &[u8; 32],
    room_id: &str,
    frame_json: &str,
) -> Result<Vec<u8>, String> {
    let env: EncryptedEnvelope =
        serde_json::from_str(frame_json).map_err(|e| format!("解析加密帧失败：{}", e))?;
    if env.v != 1 {
        return Err(format!("不支持的 E2EE 协议版本：{}", env.v));
    }
    let iv_raw = B64
        .decode(&env.iv)
        .map_err(|_| "加密帧 IV 解码失败".to_string())?;
    if iv_raw.len() != 12 {
        return Err("加密帧 IV 长度非法".to_string());
    }
    let ct_raw = B64
        .decode(&env.ct)
        .map_err(|_| "加密帧密文解码失败".to_string())?;

    let cipher = Aes256Gcm::new_from_slice(key).map_err(|_| "初始化解密器失败".to_string())?;
    let nonce = Nonce::from_slice(&iv_raw);
    cipher
        .decrypt(
            nonce,
            Payload {
                msg: &ct_raw,
                aad: room_id.as_bytes(),
            },
        )
        .map_err(|_| "端到端解密校验失败（密钥不匹配或密文被篡改）".to_string())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn test_aes_gcm_roundtrip_and_aad_protection() {
        let room = generate_room_id();
        let key_str = generate_e2ee_key();
        let key = decode_e2ee_key(&key_str).unwrap();

        let msg = br#"{"t":"req","id":"1","method":"GET","path":"/api/bootstrap"}"#;
        let frame = encrypt_frame(&key, &room, msg).unwrap();

        let plain = decrypt_frame(&key, &room, &frame).unwrap();
        assert_eq!(plain, msg);

        // 错误房间 ID（AAD 不匹配）必须解密失败
        assert!(decrypt_frame(&key, "other_room_id_12345678901234567890", &frame).is_err());

        // 错误密钥必须解密失败
        let wrong_key = decode_e2ee_key(&generate_e2ee_key()).unwrap();
        assert!(decrypt_frame(&wrong_key, &room, &frame).is_err());
    }
}
