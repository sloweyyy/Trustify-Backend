const multer = require('multer');
const path = require('path');
const httpStatus = require('http-status');
const ApiError = require('../utils/ApiError');

// One allowlist for every document upload. Extension and MIME type must both match,
// and extensions are compared case-insensitively (phones often produce .JPG / .JPEG).
const ALLOWED_TYPES = {
  '.pdf': ['application/pdf'],
  '.png': ['image/png'],
  '.jpg': ['image/jpeg'],
  '.jpeg': ['image/jpeg'],
  '.doc': ['application/msword'],
  '.docx': ['application/vnd.openxmlformats-officedocument.wordprocessingml.document'],
};

const MAX_FILE_SIZE = 5 * 1024 * 1024;

const isAllowedFile = (file) => {
  const ext = path.extname(file.originalname || '').toLowerCase();
  const mimeTypes = ALLOWED_TYPES[ext];
  return Boolean(mimeTypes && mimeTypes.includes(file.mimetype));
};

const fileFilter = (req, file, cb) => {
  if (isAllowedFile(file)) {
    return cb(null, true);
  }
  cb(new ApiError(httpStatus.BAD_REQUEST, 'Chỉ chấp nhận tệp PDF, Word (DOC, DOCX) hoặc ảnh (PNG, JPG, JPEG)'));
};

const direct = multer({ storage: multer.memoryStorage(), limits: { fileSize: MAX_FILE_SIZE }, fileFilter });

// Large multipart requests reach this point as a trusted, short-lived manifest.
const wrap = (kind) => (name) => {
  const original = direct[kind](name);
  return async (req, res, next) => {
    if (!req.uploadRelay) return original(req, res, next);
    const { fields, parts } = req.body;
    const invalid = () => new ApiError(400, 'Tệp không hợp lệ hoặc vượt quá 5 MB');
    try {
      if (!fields || !Array.isArray(parts) || (kind === 'single' && parts.length > 1)) throw invalid();
      const files = [];
      const verify = req.baseUrl === '/v1/nft' && name === 'file';
      for (const part of parts) {
        if (part.fieldname !== name || !isAllowedFile(part) || part.size > MAX_FILE_SIZE) throw invalid();
        if (verify) {
          if (!/^[a-f0-9]{64}$/.test(part.hash)) throw invalid();
          req.verificationHash = part.hash;
        } else {
          if (!/^[a-f0-9-]{36}$/.test(part.id)) throw invalid();
          const { buffer } = await require('../config/storage').readPrivateFile('relay/' + part.id);
          if (buffer.length !== part.size) throw invalid();
          part.buffer = buffer;
        }
        files.push(part);
      }
      req.body = fields;
      if (kind === 'single') req.file = files[0];
      else req.files = files;
      return next();
    } catch (error) {
      return next(error);
    }
  };
};
const upload = { single: wrap('single'), array: wrap('array'), none: () => direct.none() };

module.exports = { upload, isAllowedFile, ALLOWED_TYPES, MAX_FILE_SIZE };
