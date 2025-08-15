const { createUser, authenticateUser } = require('../user');

describe('User functionality', () => {
    test('should create a user with valid data', () => {
        const user = createUser('testuser', 'password123');
        expect(user.username).toBe('testuser');
        expect(user.password).not.toBe('password123'); // assuming password is hashed
    });

    test('should authenticate with correct credentials', () => {
        createUser('authuser', 'mypassword');
        const result = authenticateUser('authuser', 'mypassword');
        expect(result).toBe(true);
    });

    test('should not authenticate with wrong credentials', () => {
        createUser('failuser', 'rightpass');
        const result = authenticateUser('failuser', 'wrongpass');
        expect(result).toBe(false);
    });
});
