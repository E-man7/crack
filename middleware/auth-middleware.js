import { AuthHandler } from '../utils/auth-handler.js';
import { supabase } from '../utils/supabase-client.js';

export async function authMiddleware(req, res, next) {
  try {
    const { data: { session }, error } = await supabase.auth.getSession();
    
    if (error) {
      await AuthHandler.handleAuthError(error, supabase);
      return res.status(401).json({ error: 'Authentication failed' });
    }
    
    if (!session) {
      return res.status(401).json({ error: 'No active session' });
    }
    
    req.user = session.user;
    req.session = session;
    next();
    
  } catch (error) {
    console.error('Auth middleware error:', error);
    res.status(500).json({ error: 'Internal server error' });
  }
}
