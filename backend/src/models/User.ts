import mongoose, { Document, Schema } from 'mongoose';

export interface IUser extends Document {
  name: string;
  email: string;
  phone?: string;
  school?: string;
  passwordHash?: string;
  googleId?: string;
  authProvider: 'local' | 'google';
  avatar?: string;
  createdAt: Date;
}

const UserSchema = new Schema<IUser>(
  {
    name:         { type: String, required: true, trim: true },
    email:        { type: String, required: true, unique: true, lowercase: true, trim: true },
    phone:        { type: String, trim: true },
    school:       { type: String, trim: true },
    passwordHash: { type: String },
    googleId:     { type: String, unique: true, sparse: true },
    authProvider: { type: String, enum: ['local', 'google'], default: 'local' },
    avatar:       { type: String },
  },
  { timestamps: true }
);

export default mongoose.model<IUser>('User', UserSchema);
