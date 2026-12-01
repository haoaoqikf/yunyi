class UserError(Exception):
    """可安全显示给用户的错误，不包含凭据或外部响应正文。"""
