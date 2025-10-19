let refreshPromise = null;

export class AuthHandler {
  static async handleAuthError(error, supabaseClient) {
    if (error.message?.includes('Invalid Refresh Token: Already Used')) {
      console.warn('Refresh token already used, clearing session');
      await supabaseClient.auth.signOut();
      return null;
    }
    
    if (error.message?.includes('refresh_token_not_found')) {
      console.warn('Refresh token not found, clearing session');
      await supabaseClient.auth.signOut();
      return null;
    }
    
    throw error;
  }
  
  static async safeRefreshSession(supabaseClient) {
    // Prevent concurrent refresh attempts
    if (refreshPromise) {
      return refreshPromise;
    }
    
    refreshPromise = this._performRefresh(supabaseClient);
    
    try {
      const result = await refreshPromise;
      return result;
    } finally {
      refreshPromise = null;
    }
  }
  
  static async _performRefresh(supabaseClient) {
    try {
      const { data, error } = await supabaseClient.auth.refreshSession();
      
      if (error) {
        return await this.handleAuthError(error, supabaseClient);
      }
      
      return data;
    } catch (error) {
      return await this.handleAuthError(error, supabaseClient);
    }
  }
}
