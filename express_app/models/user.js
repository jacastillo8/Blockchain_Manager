let mongoose = require('mongoose');

let userSchema = mongoose.Schema({
    username: {
        type: String,
        required: true,
        unique: true
    },
    passwordHash: {
        type: String,
        required: true
    },
    role: {
        type: String,
        enum: ['student', 'admin'],
        default: 'student',
        required: true
    },
    // Set while the password is one handed out by an admin
    mustChangePassword: {
        type: Boolean,
        default: false
    },
    // Raised on every password change, which ends the sessions opened before it
    passwordVersion: {
        type: Number,
        default: 0
    },
    // Blockchain identity of a student: { bid, org, enrollmentID, department }
    chain: {
        type: Object,
        default: null
    },
    // Personal access tokens. Only their hashes are stored
    tokens: [{ name: String, hash: String, createdAt: Date }]
}, { collection: 'Users' });

let User = module.exports = mongoose.model('User', userSchema);
