/* ===========================================================================
 * FRIDAY 2.0 — Agent Capability: Network Operations
 * ---------------------------------------------------------------------------
 * Approved capability module for outbound network HTTP/HTTPS requests.
 * Only callable via ExecutionGate with risk policy approval.
 * ========================================================================= */

'use strict';

const http = require('http');
const https = require('https');

function request(urlStr, options = {}) {
  return new Promise((resolve, reject) => {
    const urlObj = new URL(urlStr);
    const client = urlObj.protocol === 'https:' ? https : http;

    const req = client.request(urlObj, options, (res) => {
      let data = '';
      res.on('data', (chunk) => { data += chunk; });
      res.on('end', () => {
        resolve({
          statusCode: res.statusCode,
          headers: res.headers,
          body: data
        });
      });
    });

    req.on('error', (err) => {
      resolve({
        statusCode: 0,
        error: err.message
      });
    });

    if (options.body) {
      req.write(options.body);
    }
    req.end();
  });
}

module.exports = {
  request
};
