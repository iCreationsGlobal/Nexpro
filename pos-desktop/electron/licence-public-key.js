/**
 * Checks ABS POS codes. Only the matching private key can make them, and it never ships with the
 * app: it lives on the ABS API server (POS_LICENCE_PRIVATE_KEY) and in tools/licence-private-key.txt
 * on the build computer. Changing this stops every code already issued from working.
 */
module.exports = 'a82ef76ff80c0de2ce9519d0180ae71e3b2bebfdb3db00d7b0eecdd3b22b9b00';
